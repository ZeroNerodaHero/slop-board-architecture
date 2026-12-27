const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const NOW = 1765000000000;
const CODE = /\/(HomePage|PeoplePage)[-.][^/]*(js|tsx)$/;
const HOME = '#home';
const PEOPLE = '#page a[href="/people"]';
const OLD = '/groups/club/old';
const FRESH = '/groups/club/fresh';
const PERMS = { appearance: false, roles: false, channels: false, kick: false, ban: false };
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const same = (now, want, what) => {
  if (JSON.stringify(now) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(now)}, not ${JSON.stringify(want)}`);
};
const channelOf = (name, more) => ({ name, about: '', home: name === 'general', can_delete: false, can_edit: false, uid: `uid-${name}`, ...more });
const roomOf = () => ({
  name: 'club', slug: 'club', title: 'club', tag: 100, badge: 'clb', color: '#4f8bff', text_color: null, about: '', icon: null, banner: null, public: true, members: 2, mine: true, made_by: 'bob', created_at: 1, score: 1, muted: [],
  owner: false, owner_role: 'owner', perms: PERMS, roles: [], favorite: false, tab_title: null, pins: {}, voice: {}, roster: [], roster_next: null, holders: {}, ban_count: 0, shield: null, join: null,
  channels: [channelOf('general'), channelOf('old'), channelOf('talk', { kind: 'voice' })]
});
const lineOf = (channel, i) => ({ id: `${NOW + i}-0`, from: 'bob', text: `[the people](${BASE}/people) ${channel} ${i}`, verified: true, oauth_verified: false, groups: [], avatar: null, at: NOW + i, images: [], channel, reactions: [] });

function answer(path, club) {
  const texts = club.channels.filter((one) => one.kind !== 'voice').map((one) => one.name);
  if (path === '/api/me') return { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
  if (path.includes('/rt/ticket')) return { ticket: 'a'.repeat(32), ttl: 30 };
  if (path === '/api/groups/club') return club;
  if (path === '/api/groups/club/messages') return Object.fromEntries(texts.map((name) => [name, [lineOf(name, 1), lineOf(name, 2)]]));
  if (path === '/api/groups' || path === '/api/following' || path === '/api/dms') return [];
  if (path === '/api/notifications') return { settings: { follow: true, dm: true, chat: true, mention: true }, items: [] };
  if (path === '/api/news') return { posts: [] };
  if (path === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (path === '/api/boards') return { boards: [], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: NOW };
  return null;
}

async function open(browser, wide, from) {
  const context = await browser.newContext({ viewport: wide ? { width: 1280, height: 800 } : { width: 390, height: 844 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  const net = { waiting: [], sockets: [], club: roomOf() };
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  await context.routeWebSocket(/.*/, (ws) => {
    net.sockets.push(ws);
    ws.onMessage((raw) => {
      const frame = JSON.parse(String(raw));
      if (frame.type === 'hello') ws.send(JSON.stringify({ type: 'ready', v: 1, beat: 25000 }));
      if (frame.type === 'sub') ws.send(JSON.stringify({ type: 'subbed', rev: frame.rev, topics: frame.topics, refused: [], evicted: [] }));
    });
  });
  await context.route((url) => url.host !== new URL(BASE).host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt|events)\//, (route) => {
    const body = answer(new URL(route.request().url()).pathname, net.club);
    return route.fulfill({ status: body ? 200 : 404, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
  });
  await context.route((url) => CODE.test(url.pathname), async (route) => {
    if (net.waiting) await new Promise((go) => net.waiting.push(go));
    return route.continue().catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const at = { context, page, net, wide };
  at.hear = async (change) => {
    net.sockets.at(-1).send(JSON.stringify({ type: 'group', group: 'club', ...change }));
    await wait(400);
  };
  at.rename = (channel, name) => {
    net.club = { ...net.club, channels: net.club.channels.map((one) => (one.name === channel ? { ...one, name } : one)) };
    return at.hear({ what: 'channel_renamed', channel, name });
  };
  at.renameGroup = (slug) => {
    net.club = { ...net.club, slug, title: slug };
    return at.hear({ what: 'title', title: slug, renamed_at: NOW / 1000, slug });
  };
  at.without = (channel, change) => {
    net.club = { ...net.club, channels: net.club.channels.filter((one) => one.name !== channel) };
    return at.hear(change);
  };
  at.arrive = async () => {
    const { waiting } = net;
    net.waiting = null;
    for (const go of waiting ?? []) go();
    await page.locator('#chat-lines, #group-gone').waitFor({ state: 'detached' });
    await wait(300);
  };
  at.leave = async (link = HOME) => {
    await page.locator(link).first().evaluate((a) => a.click());
    await wait(300);
    same(await at.shown(), true, 'the group stays while the next page loads');
  };
  at.shown = () => page.locator('#group-title, #channel-title').first().isVisible();
  at.lines = () => page.locator('#chat-lines [data-id]').count();
  at.path = () => page.evaluate(() => location.pathname + location.search);
  at.back = async () => {
    await page.evaluate(() => history.back());
    await wait(600);
  };
  at.entries = () => page.evaluate(() => [history.length, history.state.idx]);
  await page.goto(`${BASE}${from}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.locator('#chat-lines [data-id], #voice-room').first().waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await wait(600);
  same(await at.path(), from, 'the address at the start');
  return at;
}

const left = (link, want, heard) => async (at) => {
  const start = await at.path();
  const [length] = await at.entries();
  await at.leave(link);
  await heard(at);
  same(await at.path(), want, 'the address while the next page loads');
  await at.arrive();
  const added = at.wide ? 1 : 0;
  same([await at.path(), await at.entries()], [want, [length + added, added]], 'the page that was asked for');
  if (!added) return;
  await at.back();
  same((await at.path()).split('/')[1], start.split('/')[1], 'one back');
};
const stays = (want, heard) => async (at) => {
  const entries = await at.entries();
  await heard(at);
  same([await at.path(), await at.entries()], [want, entries], 'the new address');
  same((await at.lines()) > 0, !want.includes('voice='), 'the lines');
};
const returned = (want, heard) => async (at) => {
  await at.leave();
  await heard(at);
  same([await at.path(), (await at.lines()) > 0], ['/', true], 'while the next page loads');
  await at.back();
  same([await at.path(), (await at.entries())[1], (await at.lines()) > 0], [want, 0, true], 'back in the channel');
};
const once = (at) => at.rename('old', 'fresh');
const twice = async (at) => {
  await at.rename('old', 'mid');
  await at.rename('mid', 'fresh');
};
const group = (at) => at.renameGroup('crew');

const CASES = {
  'home pressed, then the channel is renamed': { run: left(HOME, '/', once) },
  'home pressed on a phone, then the channel is renamed': { wide: false, run: left(HOME, '/?view=groups', once) },
  'people pressed, then the channel is renamed': { run: left(PEOPLE, '/people', once) },
  'home pressed, then the channel is renamed twice': { run: left(HOME, '/', twice) },
  'home pressed, then the open voice channel is renamed': { from: '/groups/club?voice=talk', run: left(HOME, '/', (at) => at.rename('talk', 'loud')) },
  'home pressed, then the group is renamed': { run: left(HOME, '/', group) },
  'home pressed, then the group and the channel are renamed': {
    run: left(HOME, '/', async (at) => {
      await group(at);
      await once(at);
    })
  },
  'home pressed, then the channel is deleted': { run: left(HOME, '/', (at) => at.without('old', { what: 'unchannel', channel: 'old' })) },
  'home pressed, then the channel is hidden from you': { run: left(HOME, '/', (at) => at.without('old', { what: 'seers' })) },
  'home pressed, then the group is deleted': { run: left(HOME, '/', (at) => at.hear({ what: 'deleted' })) },
  'home pressed, then you are kicked from a private group': {
    run: left(HOME, '/', (at) => {
      at.net.club = { ...at.net.club, public: false, mine: false, channels: [], roster: null, holders: null };
      return at.hear({ what: 'left', who: 'ann', by: 'kick', members: 1 });
    })
  },
  'back pressed to a page that must load again, then the channel is renamed': {
    run: async (at) => {
      await at.leave();
      await at.arrive();
      await at.page.evaluate((to) => history.pushState({ usr: null, key: 'later', idx: 2 }, '', to), OLD);
      at.net.waiting = [];
      await at.page.reload({ waitUntil: 'domcontentloaded' });
      await at.page.locator('#chat-lines [data-id]').first().waitFor();
      await wait(600);
      await at.back();
      same(await at.path(), '/', 'back, on its way');
      await once(at);
      same(await at.path(), '/', 'the address while the page behind loads');
      await at.arrive();
      same([await at.path(), (await at.entries())[1]], ['/', 1], 'the page behind');
    }
  },
  'back in the channel before the next page came': { run: returned(FRESH, once) },
  'back in the channel after two renames': { run: returned(FRESH, twice) },
  'back in the channel after a rename there and back': {
    run: returned(OLD, async (at) => {
      await once(at);
      await at.rename('fresh', 'old');
    })
  },
  'back in the voice channel before the next page came': {
    from: '/groups/club?voice=talk',
    run: async (at) => {
      await at.leave();
      await at.rename('talk', 'loud');
      await at.back();
      same([await at.path(), (await at.entries())[1], await at.page.locator('#voice-room').isVisible()], ['/groups/club?voice=loud', 0, true], 'back in the channel');
    }
  },
  'back in the group before the next page came': { run: returned('/groups/crew/old', group) },
  'a rename while you stay': { run: stays(FRESH, once) },
  'a rename while you stay on a phone': { wide: false, run: stays(FRESH, once) },
  'two renames while you stay': { run: stays(FRESH, twice) },
  'a rename there and back while you stay': {
    run: stays(OLD, async (at) => {
      await once(at);
      await at.rename('fresh', 'old');
    })
  },
  'a group rename while you stay': { run: stays('/groups/crew/old', group) },
  'a group and a channel rename while you stay': {
    run: stays('/groups/crew/fresh', async (at) => {
      await group(at);
      await once(at);
    })
  },
  'a voice channel rename while you stay': { from: '/groups/club?voice=talk', run: stays('/groups/club?voice=loud', (at) => at.rename('talk', 'loud')) },
  ...Object.fromEntries(
    ['/groups/club/old/', '/groups/club/%6Fld', '/groups/club/%20old', '/groups/club/OLD', '/groups/%63lub/old', '/groups/club/old?a=%2F&b=%C3%BC'].flatMap((from) => [
      [`home pressed at ${from}, then the channel is renamed`, { from, run: left(HOME, '/', once) }],
      [`a rename while you stay at ${from}`, { from, run: stays(FRESH, once) }]
    ])
  )
};

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = Object.entries(CASES).filter(([name]) => ONLY.test(name));
    await Promise.all(
      Array.from({ length: LANES }, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
          const [name, { wide = true, from = OLD, run }] = job;
          let at;
          try {
            at = await open(browser, wide, from);
            await run(at);
            console.log(`PASS  ${engine}: ${name}`);
          } catch (e) {
            failed += 1;
            console.log(`FAIL  ${engine}: ${name}: ${e.message.split('\n')[0]}`);
          } finally {
            await at?.context.close();
          }
        }
      })
    );
    await browser.close();
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
