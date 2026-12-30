const playwright = require('./browser');
const { pressSave } = require('./save-key');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 4);
const NEXT_TAP_MS = 550;
const NO_ANSWER_MS = 20500;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const same = (now, want, what) => {
  if (JSON.stringify(now) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(now)}, not ${JSON.stringify(want)}`);
};
const PERMS = { appearance: true, roles: true, channels: true, kick: true, ban: true, emotes: true, filter: true };
const YEARS_AGO = 1000000000;
const OUTSIDE = { mine: false, owner: false, perms: Object.fromEntries(Object.keys(PERMS).map((power) => [power, false])), shield: null };

const ENDS = {
  refused: { answer: [403, { error: 'not allowed' }], says: / not allowed$/ },
  broken: { answer: [500, { error: 'server trouble' }], says: / server trouble$/ },
  cut: { answer: null, says: / \S+/ },
  banned: { answer: [403, { error: 'you are banned' }], says: / you are banned$/ },
  deleted: { answer: [404, { error: 'no such group' }], says: / no such group$/ },
  'turned down': { answer: [400, { error: 'too long' }], says: / too long$/ }
};

const MOSS = {
  '/api/groups/moss/about': [400, { error: 'too long' }],
  '/api/groups/moss/channels': [409, { error: 'name taken' }]
};

function site(crowd) {
  const sockets = new Set();
  const at = { held: [], sent: [], refuse: 0, ends: [], newsFirst: false, title: null, loses: null, asked: [], reads: 0 };
  const group = { name: 'garden', slug: 'garden', title: 'garden', tag: 100, badge: 'GR', color: '#3fb950', text_color: null, about: 'a place to talk', icon: null, banner: null, members: 1, mine: true, made_by: 'ann', created_at: 1, score: 1, muted: [], public: true, renamed_at: YEARS_AGO, badge_changed_at: YEARS_AGO };
  group.channels = [
    { name: 'general', uid: 'u1', home: true, can_delete: false, can_edit: true, about: '', cooldown: 0, hidden: false },
    { name: 'music', uid: 'u2', can_delete: true, can_edit: true, about: '', cooldown: 0, hidden: false }
  ];
  const room = { ...group, owner: true, owner_role: 'owner', perms: PERMS, roles: [{ id: 'r1', name: 'helpers', color: '#f85149', perms: PERMS, channels: [], cooldown: 0, position: 1 }, { id: 'r2', name: 'keepers', color: '#58a6ff', perms: PERMS, channels: [], cooldown: 0, position: 2 }], favorite: false, tab_title: null, pins: {}, voice: {}, roster: [{ name: 'ann', owner: true, avatar: null, joined: 1700000000000, roles: [], timeout: null }], roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };
  const moss = { ...room, name: 'moss', slug: 'moss', title: 'moss', badge: 'MO', color: '#58a6ff' };
  const now = () => Math.floor(Date.now() / 1000);
  at.news = (what, more) => {
    for (const socket of sockets) socket.send(JSON.stringify({ type: 'group', group: 'garden', what, ...more }));
  };
  const SAVES = [
    [/^PUT .*\/garden\/about$/, ({ about }) => ((room.about = about), ['about', { about }, { about }])],
    [/^PUT .*\/garden\/tab-title$/, ({ tab_title }) => ((room.tab_title = tab_title), ['tab_title', { tab_title }, { tab_title }])],
    [/^PUT .*\/garden\/color$/, ({ color }) => (Object.assign(room, { color, text_color: null }), ['color', { color, text_color: null }, { color, text_color: null }])],
    [/^PUT .*\/garden\/name$/, ({ name }) => {
      if (at.title === null) Object.assign(room, { title: name, renamed_at: now() });
      const done = { title: room.title, renamed_at: room.renamed_at, slug: 'garden' };
      return [at.title === null && 'title', done, done];
    }],
    [/^PUT .*\/garden\/badge$/, ({ badge }) => {
      Object.assign(room, { badge, badge_changed_at: now() });
      return ['badge', { badge, badge_changed_at: room.badge_changed_at }, { badge, badge_changed_at: room.badge_changed_at }];
    }],
    [/^PUT .*\/garden\/owner-role$/, ({ name }) => ((room.owner_role = name), ['owner_role', { name }, { name }])],
    [/^PUT .*\/garden\/channels\/[\w-]+$/, ({ name }) => {
      const channel = room.channels[1].name;
      room.channels[1] = { ...room.channels[1], name };
      room.roles = room.roles.map((role) => ({ ...role, channels: role.channels.map((one) => (one === channel ? name : one)) }));
      return ['channel_renamed', { channel, name, uid: 'u2' }, room.channels[1]];
    }],
    [/^PATCH .*\/garden\/roles\/r1$/, ({ perms, ...part }) => ((room.roles[0] = { ...room.roles[0], ...part, perms: { ...room.roles[0].perms, ...perms } }), ['role', { role: room.roles[0] }, room.roles[0]])],
    [/^PUT .*\/garden\/channels\/[\w-]+\/cooldown$/, ({ seconds }) => {
      room.channels[1] = { ...room.channels[1], cooldown: seconds };
      return ['channel_cooldown', { channel: room.channels[1].name, cooldown: seconds }, { cooldown: seconds }];
    }],
    [/^PUT .*\/garden\/channels\/[\w-]+\/roles$/, ({ add, remove = [] }) => {
      const { name } = room.channels[1];
      room.roles = room.roles.map((role) => (add.includes(role.id) ? { ...role, channels: [name] } : remove.includes(role.id) ? { ...role, channels: [] } : role));
      return ['seers', {}, { channel: name, roles: add, hidden: false }];
    }],
    [/^POST .*\/automod\/words$/, ({ word }) => [null, null, { word, normalized: word }]],
    [/^POST .*\/garden\/ban$/, () => [null, null, null]]
  ];
  const me = { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
  at.theirs = (path, body) => {
    const [what, news] = SAVES.find(([ask]) => ask.test(path))[1](body);
    at.news(what, news);
  };
  const answers = {
    '/api/me': me,
    '/api/config/turnstile': { enabled: false, siteKey: null },
    '/api/groups': [group, moss],
    '/api/explore': { yours: [group, moss], discover: [] },
    '/api/groups/garden': room,
    '/api/groups/moss': moss,
    '/api/groups/moss/messages': { general: [] },
    '/api/groups/moss/join-requests': [],
    '/api/groups/garden/messages': { general: [] },
    '/api/groups/garden/join-requests': [],
    '/api/groups/garden/automod': { enabled: true, mode: 'censor', warns_before_timeout: 3, window_minutes: 10, timeout_seconds: 600, warns_before_ban: 0 },
    '/api/groups/garden/automod/words': { items: [], next_cursor: null, total: 0 },
    '/api/groups/garden/bans': { items: [], next_cursor: null, total: 0 },
    '/api/notifications': { settings: {}, items: [] },
    '/api/anon-requests': { requests: [] },
    '/api/news': { posts: [] },
    '/api/feed': { posts: [] },
    '/api/boards': { boards: [], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: 1 },
    '/api/following': [],
    '/api/dms': []
  };
  at.sockets = sockets;
  at.moss = {};
  at.room = room;
  const said = (n) => ({ id: `${1700000000000 + n}-0`, from: 'pal1', text: `words number ${n}`, verified: true, oauth_verified: false, groups: [], avatar: null, at: 1700000000000 + n, images: [], channel: 'general', reactions: [] });
  const lists = { lines: [], bans: [{ name: 'moss', avatar: null, reason: '', banned_at: 1, by: 'ann' }], timeouts: [{ name: 'pal2', avatar: null, until: now() + 3600, reason: '', by: 'ann', member: true, created_at: 1 }], words: [{ word: 'weeds', normalized: 'weeds' }], emotes: [{ id: 'e1', name: 'wave', by: 'ann' }], asks: [{ name: 'fo4', avatar: null, requested_at: 1, invite: null, kid: null, note: '', ip_banned: true }], invites: [{ code: 'abc', url: '/join/abc', max_uses: null, uses: 0, auto_approve: false, expires_at: null, revoked: false, created_at: 1, created_by: 'ann' }] };
  at.lists = lists;
  const page = (items) => ({ items, next_cursor: null, total: items.length });
  if (crowd) {
    const held = ({ id, name, color }) => ({ id, name, color });
    const person = (name, more) => ({ name, owner: false, avatar: null, joined: 1700000000000, roles: [], timeout: null, ...more });
    lists.lines.push(said(1), said(2));
    room.roster.push(person('pal1', { roles: [held(room.roles[0])] }), person('pal2', { timeout: lists.timeouts[0].until }), person('fo3', { owner: true }));
    Object.assign(room, { members: 4, holders: { r1: ['pal1'] }, member_order: 'name', adult: false, adult_locked: false, ...(crowd === 'private' && { public: false, shield: { id: 's1', epoch: 1, rotate_since: null, keeper: true, keepers: [], pending_count: 0 } }) });
    Object.assign(answers, { '/api/groups/garden/messages': { general: lists.lines }, '/api/groups/garden/bans': page(lists.bans), '/api/groups/garden/timeouts': page(lists.timeouts), '/api/groups/garden/automod/words': page(lists.words), '/api/groups/garden/emotes': { emotes: lists.emotes, max: 50, manage: true }, '/api/groups/garden/join-requests': lists.asks, '/api/groups/garden/invites': lists.invites });
  }
  const without = (list, is) => list.splice(0, list.length, ...list.filter((one) => !is(one)));
  const goes = (who) => {
    without(room.roster, ({ name }) => name === who);
    room.holders.r1 = room.holders.r1.filter((name) => name !== who);
  };
  const DOES = [
    [/^PUT access$/, (_, body) => Object.assign(room, body)],
    [/^PUT adult$/, (_, body) => Object.assign(room, body)],
    [/^DELETE adult\/lock$/, () => Object.assign(room, { adult_locked: false })],
    [/^PUT order$/, (_, { order }) => (room.member_order = order)],
    [/^POST channels$/, (_, { name, kind }) => room.channels.push({ name, kind, uid: `u-${name}`, about: '', home: false, can_delete: true, can_edit: true, made_by: 'ann', cooldown: 0 })],
    [/^PUT channels$/, (_, { order }) => room.channels.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name))],
    [/^DELETE channels\/(\w+)$/, (who) => without(room.channels, ({ name }) => name === who)],
    [/^POST roles$/, (_, body) => room.roles.push({ ...body, id: `r-${body.name.replace(' ', '')}`, position: 9 })],
    [/^DELETE roles\/(\w+)$/, (who) => without(room.roles, ({ id }) => id === who)],
    [/^POST roles\/r2\/members$/, (_, { name }) => {
      room.holders.r2 = [name];
      room.roster.find((one) => one.name === name).roles.push({ id: 'r2', name: 'keepers', color: '#58a6ff' });
    }],
    [/^POST roles\/r1\/members$/, (_, { name }) => {
      room.holders.r1 = [name];
      room.roster.find((one) => one.name === name).roles = [{ id: 'r1', name: 'helpers', color: '#f85149' }];
    }],
    [/^DELETE roles\/r1\/members\/(\w+)$/, (who) => {
      room.holders.r1 = [];
      room.roster.find(({ name }) => name === who).roles = [];
    }],
    [/^POST timeout$/, (_, { name, seconds }) => {
      without(lists.timeouts, (one) => one.name === name);
      lists.timeouts.unshift({ name, avatar: null, until: now() + seconds, reason: '', by: 'ann', member: true, created_at: now() });
      room.roster.find((one) => one.name === name).timeout = now() + seconds;
    }],
    [/^DELETE timeout\/(\w+)$/, (who) => {
      without(lists.timeouts, ({ name }) => name === who);
      room.roster.find(({ name }) => name === who).timeout = null;
    }],
    [/^POST kick$/, (_, { name }) => goes(name)],
    [/^POST voice-mute$/, (_, { muted }) => (room.voice.talk[0].muted = muted)],
    [/^POST voice-disconnect$/, () => (room.voice = {})],
    [/^DELETE channels\/general\/messages\/([\d-]+)$/, (which) => without(lists.lines, ({ id }) => id === which)],
    [/^POST ban$/, (_, { name, reason }) => {
      goes(name);
      lists.bans.unshift({ name, avatar: null, reason, banned_at: now(), by: 'ann' });
    }],
    [/^DELETE bans\/(\w+)$/, (who) => without(lists.bans, ({ name }) => name === who)],
    [/^POST transfer$/, (_, { name }) => {
      room.owner = false;
      room.roster[0].owner = false;
      room.roster.find((one) => one.name === name).owner = true;
    }],
    [/^DELETE owners\/(\w+)$/, (who) => (room.roster.find(({ name }) => name === who).owner = false)],
    [/^PATCH emotes\/e1$/, (_, { name }) => (lists.emotes[0].name = name)],
    [/^DELETE emotes\/e1$/, () => lists.emotes.splice(0)],
    [/^DELETE automod\/words\/weeds$/, () => lists.words.splice(0)],
    [/^POST join-requests\/fo4\/approve$/, () => {
      lists.asks.splice(0);
      room.roster.push({ ...room.roster[1], name: 'fo4', roles: [] });
    }],
    [/^POST join-requests\/fo4\/deny$/, () => lists.asks.splice(0)],
    [/^POST invites$/, (_, body) => lists.invites.unshift({ ...lists.invites[0], auto_approve: body.auto_approve, created_at: Date.now(), expires_at: Date.now() + body.expires_in_secs * 1000, code: 'new', url: '/join/new' })],
    [/^DELETE invites\/abc$/, () => (lists.invites[0].revoked = true)],
    [/^PUT keepers$/, (_, { names }) => (room.shield.keepers = names)],
    [/^POST join$/, () => (room.join ? (room.join = { pending: true }) : Object.assign(room, { mine: true, members: room.members + 1 }))],
    [/^DELETE join-requests\/mine$/, () => (room.join = { pending: false })],
    [/^POST leave$/, () => {
      at.deleted = room.members === 1;
      Object.assign(room, { ...OUTSIDE, members: room.members - 1 });
    }],
    [/^POST invites\/share$/, () => lists.invites.unshift({ ...lists.invites[0], code: 'share', url: '/join/share', created_at: Date.now(), expires_at: Date.now() + 7 * 24 * 3600000 })],
    [/^DELETE $/, () => (at.deleted = true)]
  ];
  at.respond = async (method, path, body) => {
    if (path === '/api/logout') answers['/api/me'] = { name: null };
    if (path === '/api/login') answers['/api/me'] = { ...me, id: '00000000-0000-0000-0000-000000000002', name: body.name };
    if (path === '/api/logout' || path === '/api/login') return [200, { name: answers['/api/me'].name }];
    if (path.endsWith('/free')) return [200, { free: false }];
    if (method !== 'GET' && path in MOSS) {
      await new Promise((go) => (at.moss[path] = go));
      return MOSS[path];
    }
    if (crowd && method === 'GET' && path.startsWith('/api/groups/garden')) {
      at.reads += 1;
      if (at.readsFail) return [500, { error: 'server trouble' }];
      const who = /\/members\/(\w+)$/.exec(path)?.[1];
      const member = room.roster.find(({ name }) => name === who);
      if (path.endsWith('/members/pal1/messages')) return [200, { lines: [], next: null }];
      if (who) return member ? [200, member] : [404, { error: 'they are not in the group' }];
      if (at.deleted) return [404, { error: 'no such group' }];
    }
    const around = /^\/chat\/garden\/general\/around\/([\d-]+)$/.exec(path)?.[1];
    if (around) return lists.lines.some(({ id }) => id === around) ? [200, { lines: lists.lines }] : [404, { error: 'no such line' }];
    const asks = `${method} ${path.replace(/^\/api\/groups\/garden\/?/, '')}`;
    const does = at.loses && DOES.find(([ask]) => ask.test(asks));
    if (does) {
      at.asked.push(asks);
      if (at.loses === 'answer') does[1](does[0].exec(asks)[1], body);
      return new Promise(() => undefined);
    }
    const save = SAVES.find(([ask]) => ask.test(`${method} ${path}`));
    if (!save) return path in answers ? [200, answers[path]] : [404, null];
    at.sent.push(Object.values(body)[0]);
    const hold = new Promise((go) => at.held.push(go));
    const end = at.ends.shift();
    if (end) {
      await hold;
      return ENDS[end].answer;
    }
    if (at.refuse > 0) {
      at.refuse -= 1;
      await hold;
      return [403, { error: 'not allowed' }];
    }
    if (!at.newsFirst) await hold;
    const channel = /\/channels\/([\w-]+)/.exec(path)?.[1];
    if (channel && !room.channels.some(({ name }) => name === channel)) return [404, { error: `no such channel: ${channel}` }];
    const [what, news, done] = save[1](body);
    at.before?.();
    if (what) at.news(what, news);
    if (at.newsFirst) await hold;
    return [200, done];
  };
  return at;
}

async function open(browser, phone, { width = 1280, text = 100, height = 700, members = [], crowd = null, waits = null, set, path = '/groups/garden?manage', ready = '#chat-lines [data-line-actions]' } = {}) {
  const at = site(crowd);
  set?.(at);
  at.room.roster.push(...members);
  if (members.length) at.room.member_order = 'name';
  const context = await browser.newContext({ ...(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width, height } }), serviceWorkers: 'block', reducedMotion: 'reduce', colorScheme: 'light' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  if (waits)
    await context.addInitScript((ms) => {
      const limit = AbortSignal.timeout.bind(AbortSignal);
      AbortSignal.timeout = (asked) => limit(asked === 20000 ? ms : asked);
    }, waits);
  if (text !== 100) await context.addInitScript((size) => localStorage.setItem('settings.textSize', String(size)), text);
  await context.routeWebSocket(/.*/, (socket) => {
    at.sockets.add(socket);
    socket.onMessage((raw) => {
      const { type, rev, topics = [] } = JSON.parse(raw);
      if (type === 'hello') socket.send(JSON.stringify({ type: 'ready', v: 1, beat: 20000 }));
      if (type === 'sub') socket.send(JSON.stringify({ type: 'subbed', rev, topics }));
    });
  });
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const answer = await at.respond(route.request().method(), new URL(route.request().url()).pathname, route.request().postDataJSON?.());
    if (!answer) return route.abort('connectionreset').catch(() => undefined);
    const [status, body] = answer;
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(`${BASE}${path}`);
  await page.locator(path.endsWith('manage') ? '#manage-tab-bans' : ready).first().waitFor({ state: 'attached' });
  const press = async (selector) => {
    if (phone) await wait(NEXT_TAP_MS);
    await (phone ? page.locator(selector).tap() : page.locator(selector).click());
  };
  const until = async (read, want, what) => {
    const end = Date.now() + 4000;
    let now = await read();
    while (JSON.stringify(now) !== JSON.stringify(want) && Date.now() < end) {
      await wait(30);
      now = await read();
    }
    same(now, want, what);
  };
  const field = (id) => page.evaluate((id) => {
    const el = document.getElementById(id);
    if (!el) return null;
    return `${el.value.slice(0, el.selectionStart)}[${el.value.slice(el.selectionStart, el.selectionEnd)}]${el.value.slice(el.selectionEnd)}${el === document.activeElement ? '' : ' left'}${el.disabled ? ' shut' : ''}`;
  }, id);
  const settings = async () => {
    if (!(await page.locator('#group-manage-open').isVisible())) await press('#group-drawer-open');
    await press('#group-manage-open');
    await page.locator('#group-manage').waitFor();
  };
  const manage = async (inSettings = true) => {
    await press('a[href^="/groups/garden"]:visible >> nth=0');
    await page.locator('#group-room').waitFor();
    if (inSettings) await settings();
  };
  return {
    at,
    context,
    manage,
    fromList: async (inSettings) => {
      await page.goto(`${BASE}/groups`);
      await manage(inSettings);
    },
    leaves: async (shut) => {
      if (!shut) await press('#group-manage-close');
      await page.locator('#group-manage-title').waitFor({ state: 'detached' });
      if (!phone) await press('a[href="/"]:visible');
      for (let i = 0; phone && i < 4 && (await page.locator('#group-room').count()); i += 1) {
        await page.goBack();
        await wait(300);
      }
      await page.locator('#group-room').waitFor({ state: 'detached' });
    },
    goes: async (to) => {
      const link = to === 'home' ? 'a[href="/"]' : to === 'another group' ? 'a[href^="/groups/moss"]' : 'a[href="/profile/ann"]';
      if (to === 'another group' && !phone) await press('a[href="/groups"]:visible');
      if (to === 'another group' && phone && !(await page.locator(`${link}:visible`).count())) await page.goBack();
      if (to === 'own profile' && phone) await press('#user-drawer-open:visible');
      if (to !== 'home' || phone) await press(`${link}:visible >> nth=0`);
      if (to === 'another group') await page.locator('#group-room').waitFor();
      await page.waitForURL((url) => (to === 'home' ? url.pathname === '/' : url.pathname.startsWith(to === 'own profile' ? '/profile/ann' : '/groups/moss')));
      await wait(phone ? 600 : 200);
    },
    becomes: async (name) => {
      const panel = async () => {
        if (phone && !(await page.locator('#user-drawer-open[aria-expanded=true]').count())) await press('#user-drawer-open:visible');
        if (!phone) await page.mouse.move(30, 300);
      };
      await panel();
      await press('#logout');
      await page.locator('#login-link, #account-login').first().waitFor({ state: 'attached' });
      await panel();
      await press('#login-link:visible, #account-login:visible');
      await page.locator('#auth-name').fill(name);
      await page.locator('#auth-password').fill('a-password-1!');
      await press('#auth-submit');
      await page.locator('#auth-dialog').waitFor({ state: 'detached' });
      if (!phone) return page.mouse.move(900, 6);
      if (await page.locator('#user-drawer-open[aria-expanded=true]').count()) await page.keyboard.press('Escape');
      await wait(600);
    },
    large: () => page.evaluate(() => localStorage.setItem('settings.textSize', '125')),
    fits: () => page.evaluate(() => {
      const notice = document.getElementById('group-action-error');
      const title = notice.querySelector('h2');
      return notice.scrollWidth <= notice.clientWidth && title.scrollWidth <= title.clientWidth;
    }),
    settings,
    moss: async (path) => {
      at.moss[path]();
      await wait(250);
    },
    mossHeld: (n) => until(async () => Object.keys(at.moss).length, n, 'saves of moss on their way'),
    named: async (name, why) => {
      const now = await page.evaluate(() => {
        const [notice, ...others] = document.querySelectorAll('dialog[open]');
        const ids = [...document.querySelectorAll('[id^="group-action-error"]')].map(({ id }) => id);
        const said = (attribute) => document.getElementById(notice?.getAttribute(attribute))?.innerText;
        return [notice?.id, others.length, ids.length - new Set(ids).size, said('aria-labelledby'), said('aria-describedby'), notice?.querySelector('h2').innerText];
      });
      same(now, ['group-action-error', 0, 0, name, why, name], 'the notice, others, ids twice and its words');
      same(await page.getByRole('dialog', { name, exact: true }).count(), 1, `dialogs called ${name}`);
    },
    notices: () => page.locator('dialog[open]').count(),
    path: () => new URL(page.url()).pathname,
    comesBack: async () => {
      if (!phone) await press('a[href="/groups"]:visible');
      await manage();
    },
    page,
    press,
    field,
    keys: async (...names) => {
      for (const name of names) await page.keyboard.press(name);
    },
    type: async (id, words) => {
      for (const letter of words) {
        const before = await field(id);
        await page.keyboard.press(letter);
        const [head, tail] = before.split(/\[.*\]/);
        same(await field(id), `${head}${letter}[]${tail}`, `after ${letter}`);
      }
    },
    into: async (tab, id, row) => {
      if (await page.locator(`#manage-tab-${tab}`).isVisible()) await press(`#manage-tab-${tab}`);
      if (row) await press(`#${row}`);
      await press(`#${id}`);
      await page.evaluate((id) => document.getElementById(id).setSelectionRange(99, 99), id);
    },
    write: async (id, words) => {
      await press(`#${id}`);
      await page.keyboard.press('ControlOrMeta+a');
      await page.keyboard.type(words);
    },
    pick: (id, color) => page.locator(`#${id}`).fill(color),
    color: () => page.evaluate(() => document.getElementById('group-color').value),
    says: (selector, read) => page.locator(selector).first().evaluate(read),
    gone: async (id) => until(() => page.evaluate((id) => !document.getElementById(id), id), true, `#${id} gone`),
    out: async (n) => until(async () => at.held.length, n, 'saves on their way'),
    room: () => page.locator('#group-room').waitFor(),
    answer: async (first) => {
      if (first) at.before = first;
      at.held.shift()();
      await wait(250);
    },
    said: () => page.evaluate(() => [...document.querySelectorAll('#group-manage-error, #group-action-error')].flatMap((box) => box.innerText.split('\n')).map((line) => line.trim()).filter((line) => line && line !== 'ok').join(' ')),
    told: (words) => until(() => page.evaluate(() => document.getElementById('group-manage-error')?.innerText.split('\n').map((line) => line.trim()).filter((line) => line && line !== 'ok').join(' ') ?? ''), words, 'the notice')
  };
}

const FIELDS = {
  about: ['about', 'group-about', 'a place to talk'],
  'tab title': ['about', 'group-tab-title', ''],
  'owner role': ['roles', 'owner-role-name', 'owner', 'role-row-owner'],
  'channel name': ['channels', 'channel-name', 'music', 'channel-open-music'],
  'role name': ['roles', 'role-name', 'helpers', 'role-row-r1']
};
const CLOSES = new Set(['owner role', 'channel name', 'role name']);
const CASES = {};
for (const [what, [tab, id, before, row]] of Object.entries(FIELDS)) {
  for (const newsFirst of [false, true])
    CASES[`${what}: typing on while it is saved${newsFirst ? ', the news before the answer' : ''}`] = async (it) => {
      it.at.newsFirst = newsFirst;
      await it.into(tab, id, row);
      await it.type(id, 'two');
      await it.keys('Enter');
      await it.out(1);
      await it.type(id, 'more');
      await it.keys('ArrowLeft', 'Shift+ArrowLeft');
      await it.answer();
      same([await it.field(id), it.at.sent], [`${before}twomo[r]e`, [`${before}two`]], 'the field and what was sent');
      await it.keys('ArrowRight', 'ArrowRight', 'Enter');
      await it.out(1);
      await it.answer();
      same([await it.field(id), it.at.sent], [CLOSES.has(what) ? null : `${before}twomore[]`, [`${before}two`, `${before}twomore`]], 'after the second save');
    };
  CASES[`${what}: a save asked for while one is out`] = async (it) => {
    await it.into(tab, id, row);
    await it.type(id, 'two');
    await it.keys('Enter');
    await it.out(1);
    await it.type(id, 'more');
    await it.keys('Enter');
    await wait(150);
    await it.out(1);
    await it.answer();
    await it.out(1);
    await it.answer();
    same([await it.field(id), it.at.sent, it.at.held.length], [CLOSES.has(what) ? null : `${before}twomore[]`, [`${before}two`, `${before}twomore`], 0], 'the field and what was sent');
  };
}
const LEAVES = {
  'and waits': null,
  'and closes settings': async (it) => it.press('#group-manage-close'),
  'and presses escape': async (it) => it.keys('Escape')
};
const PRESSED = {
  ...Object.fromEntries(Object.entries(FIELDS).map(([what, [tab, id, before, row]]) => [what, {
    id,
    into: (it) => it.into(tab, id, row),
    put: (it, words) => it.type(id, words),
    save: (it) => it.keys('Enter'),
    words: [`${before}two`, `${before}twomore`],
    left: `${before}twomorelast[]`
  }])),
  color: {
    id: 'group-color',
    into: (it) => it.press('#manage-tab-about'),
    put: (it, words) => it.press(`[data-swatch="${{ two: '#f85149', more: '#f2cc60', last: '#bc8cff' }[words]}"]`),
    save: (it) => it.press('#group-color-save'),
    words: ['#f85149', '#f2cc60'],
    left: '#bc8cff'
  }
};
for (const [what, { id, into, put, save, words, left }] of Object.entries(PRESSED)) {
  for (const [how, leave] of Object.entries(LEAVES))
    CASES[`${what}: saves twice, types on ${how}: the second press is stored`] = async (it) => {
      await into(it);
      await put(it, 'two');
      await save(it);
      await it.out(1);
      await put(it, 'more');
      await save(it);
      await put(it, 'last');
      if (leave) {
        await leave(it);
        await it.gone(id);
      }
      await it.answer();
      await it.out(1);
      await it.answer();
      same([it.at.sent, it.at.held.length], [words, 0], 'what was sent');
      if (!leave) same(what === 'color' ? await it.color() : await it.field(id), left, 'the field');
    };
  CASES[`${what}: saves once, types on and closes settings: the press is stored`] = async (it) => {
    await into(it);
    await put(it, 'two');
    await save(it);
    await it.out(1);
    await put(it, 'more');
    await it.press('#group-manage-close');
    await it.gone(id);
    await it.answer();
    same([it.at.sent, it.at.held.length], [words.slice(0, 1), 0], 'what was sent');
  };
}
const FORMS = {
  role: {
    into: (it) => it.into('roles', 'role-name', 'role-row-r1'),
    again: '#role-row-r1',
    cancel: '#role-cancel',
    save: '#role-save',
    now: ({ roles: [{ name, color, cooldown, perms }] }) => ({ name, color, cooldown, kick: perms.kick, ban: perms.ban }),
    fields: {
      name: [(it) => it.write('role-name', 'one'), (it) => it.write('role-name', 'three'), { name: 'one' }, { name: 'three' }],
      color: [(it) => it.pick('role-color', '#112233'), (it) => it.pick('role-color', '#445566'), { color: '#112233' }, { color: '#445566' }],
      'wait time': [(it) => it.press('#role-cooldown-30'), (it) => it.press('#role-cooldown-60'), { cooldown: 30 }, { cooldown: 60 }],
      power: [(it) => it.press('#role-perm-kick'), (it) => it.press('#role-perm-ban'), { kick: false }, { ban: false }]
    }
  },
  channel: {
    into: (it) => it.into('channels', 'channel-name', 'channel-open-music'),
    again: '#channel-open-music',
    cancel: '#channel-cancel',
    save: '#channel-save',
    now: ({ channels: [, { name, cooldown }], roles }) => ({ name, cooldown, seers: roles.filter((role) => role.channels.length).map((role) => role.id).join() }),
    fields: {
      name: [(it) => it.write('channel-name', 'one'), (it) => it.write('channel-name', 'three'), { name: 'one' }, { name: 'three' }],
      'wait time': [(it) => it.press('#channel-cooldown-30'), (it) => it.press('#channel-cooldown-60'), { cooldown: 30 }, { cooldown: 60 }],
      'who sees it': [(it) => it.press('#channel-role-r1'), (it) => it.press('#channel-role-r2'), { seers: 'r1' }, { seers: 'r1,r2' }]
    }
  }
};
for (const [what, { into, again, cancel, save, now, fields }] of Object.entries(FORMS))
  for (const [waiting, [change, , wants]] of Object.entries(fields))
    for (const [then, [before, after, first, last]] of Object.entries(fields))
      if (waiting !== then)
        CASES[`${what}: the ${waiting} waits, the form is opened again and the ${then} is saved: both are stored`] = async (it) => {
          const start = now(it.at.room);
          await into(it);
          await before(it);
          await it.press(save);
          await it.out(1);
          await change(it);
          await it.press(save);
          await it.press(cancel);
          await it.press(again);
          await after(it);
          await it.press(save);
          for (let i = 0; i < 3; i += 1) {
            await it.out(1);
            await it.answer();
          }
          same([now(it.at.room), it.at.sent.length, it.at.held.length], [{ ...start, ...first, ...wants, ...last }, 3, 0], 'what is stored');
          await heard(it, null);
        };
const STORED = {
  about: (room) => room.about,
  'tab title': (room) => room.tab_title ?? '',
  'owner role': (room) => room.owner_role,
  'channel name': (room) => room.channels[1].name,
  'role name': (room) => room.roles[0].name
};
const ROWS = { 'channel name': (name) => `channel-open-${name}` };
for (const [what, [tab, id, before, row]] of Object.entries(FIELDS))
  for (const [words, again] of [['the old words again', before], ['new words', `${before}more`]])
    CASES[`${what}: saves twice, ${words}, and leaves the group: the second press is stored`] = async (it) => {
      await it.fromList();
      await it.into(tab, id, row);
      await it.type(id, 'two');
      await it.keys('Enter');
      await it.out(1);
      await it.keys('Backspace', 'Backspace', 'Backspace');
      if (again !== before) await it.type(id, 'more');
      await it.keys('Enter');
      await it.leaves();
      await it.answer();
      await it.out(1);
      await it.answer();
      same([it.at.sent, STORED[what](it.at.room), it.at.held.length], [[`${before}two`, again], again, 0], 'what was sent and what is stored');
      await it.comesBack();
      await it.into(tab, id, ROWS[what]?.(again) ?? row);
      same(await it.field(id), `${again}[]`, 'the field when settings is opened again');
    };
for (const [what, wait30, save, kept] of [
  ['channel name', '#channel-cooldown-30', '#channel-save', (room) => room.channels[1]],
  ['role name', '#role-cooldown-30', '#role-save', (room) => room.roles[0]]
])
  CASES[`${what}: saves it, then a cooldown, and leaves the group: both are stored`] = async (it) => {
    const [tab, id, before, row] = FIELDS[what];
    await it.fromList();
    await it.into(tab, id, row);
    await it.type(id, 'two');
    await it.keys('Enter');
    await it.out(1);
    await it.press(wait30);
    await it.press(save);
    await it.leaves();
    await it.answer();
    await it.out(1);
    await it.answer();
    const { name, cooldown } = kept(it.at.room);
    same([name, cooldown], [`${before}two`, 30], 'what is stored');
  };
const REFUSED = { ...FIELDS, name: ['about', 'group-name', 'garden'], badge: ['about', 'group-badge', 'GR'] };
for (const [what, [tab, id, before, row]] of Object.entries(REFUSED))
  CASES[`${what}: typing on while a save is refused`] = async (it, phone) => {
    const [first, then] = what === 'badge' ? ['A', 'B'] : ['two', 'more'];
    it.at.refuse = 1;
    await it.into(tab, id, row);
    await it.type(id, first);
    await it.keys('Enter');
    await it.out(1);
    await it.type(id, then);
    await it.answer();
    await it.told(phone ? `${what === 'name' ? 'group name' : what} not saved not allowed` : 'not allowed');
    same([(await it.field(id)).replace(' left', ''), it.at.sent], [`${before}${first}${then}[]`, [`${before}${first}`]], 'the field and what was sent');
    if (phone) return;
    await it.keys('Enter');
    await it.out(1);
    await it.answer();
    same(it.at.sent, [`${before}${first}`, `${before}${first}${then}`], 'what was sent');
    await it.told('');
  };
const COOLDOWN = {
  'channel name': ['channel', (room) => room.channels[1].cooldown],
  'role name': ['role', (room) => room.roles[0].cooldown]
};
const heard = async (it, want) => {
  const end = Date.now() + 2500;
  let now = await it.said();
  while (want && !want.test(now) && Date.now() < end) {
    await wait(30);
    now = await it.said();
  }
  if (want ? !want.test(now) : now !== '') throw new Error(`the notice: ${JSON.stringify(now)}, not ${want ?? 'silence'}`);
};
const starts = async (it, what, ends) => {
  const [tab, id, , row] = FIELDS[what];
  it.at.ends = ends;
  await it.into(tab, id, row);
  await it.type(id, 'two');
  await it.keys('Enter');
  await it.out(1);
};
const TOLD = '#group-action-error';
const closes = async (it, how, path) => {
  await (how === 'ok' ? it.press(`${TOLD}-ok`) : it.keys('Escape'));
  await it.gone(TOLD.slice(1));
  await wait(300);
  same([await it.said(), await it.notices(), it.path()], ['', 0, path], `after ${how}`);
};
const settles = async (it, closes, answers, late) => {
  if (closes) {
    await it.press('#group-manage-close');
    await it.gone('group-manage');
  }
  if (late) await wait(NO_ANSWER_MS);
  for (let i = 0; i < answers; i += 1) {
    await it.answer();
    if (i + 1 < answers) await it.out(1);
  }
};
const named = (what, end) => new RegExp(`^${what} not saved:?${ENDS[end].says.source}`);
for (const closes of [false, true]) {
  const how = closes ? ', settings closed' : '';
  for (const [what, [, id, before]] of Object.entries(FIELDS)) {
    for (const end of what === 'about' ? ['refused', 'broken', 'cut'] : ['refused', 'cut']) {
      CASES[`${what}: the first save is ${end} and the second is stored: nothing is told${how}`] = async (it) => {
        await starts(it, what, [end]);
        await it.type(id, 'more');
        await it.keys('Enter');
        await settles(it, closes, 2);
        same(STORED[what](it.at.room), `${before}twomore`, 'what is stored');
        await heard(it, null);
      };
    }
    CASES[`${what}: both saves are refused: told once, by name${how}`] = async (it) => {
      await starts(it, what, ['refused', 'refused']);
      await it.type(id, 'more');
      await it.keys('Enter');
      await settles(it, closes, 2);
      same(STORED[what](it.at.room), before, 'what is stored');
      await heard(it, new RegExp(`${named(what, 'refused').source}$`));
    };
    if (closes)
      CASES[`${what}: a refused save is told by name, settings closed`] = async (it) => {
        await starts(it, what, ['refused']);
        await settles(it, true, 1);
        await heard(it, named(what, 'refused'));
      };
    if (!COOLDOWN[what]) continue;
    const [form, cooldown] = COOLDOWN[what];
    for (const end of ['refused', 'cut']) {
      CASES[`${what}: the first save is ${end}, the same one opened again stores its cooldown: the name is told${how}`] = async (it) => {
        await starts(it, what, [end]);
        await it.press(`#${form}-cancel`);
        await it.press(`#${FIELDS[what][3]}`);
        await it.press(`#${form}-cooldown-30`);
        await it.press(`#${form}-save`);
        await settles(it, closes, 2);
        same([STORED[what](it.at.room), cooldown(it.at.room)], [before, 30], 'what is stored');
        await heard(it, named(what, end));
      };
    }
    CASES[`${what}: the first save is refused, the second brings the name and the cooldown: nothing is told${how}`] = async (it) => {
      await starts(it, what, ['refused']);
      await it.press(`#${form}-cooldown-30`);
      await it.press(`#${form}-save`);
      await settles(it, closes, form === 'channel' ? 3 : 2);
      same([STORED[what](it.at.room), cooldown(it.at.room)], [`${before}two`, 30], 'what is stored');
      await heard(it, null);
    };
  }
  CASES[`about: the first save gets no answer and the second is stored: nothing is told${how}`] = async (it) => {
    await starts(it, 'about', ['cut']);
    await it.type('group-about', 'more');
    await it.keys('Enter');
    await settles(it, closes, 2, true);
    same(it.at.room.about, 'a place to talktwomore', 'what is stored');
    await heard(it, null);
  };
}
for (const [what, { into, again, cancel, save, now }] of Object.entries(FORMS))
  for (const closes of [false, true])
    CASES[`${what}: a waiting wait time is refused after the form was opened again: told once, by name${closes ? ', settings closed' : ''}`] = async (it) => {
      const start = now(it.at.room);
      it.at.ends = [null, 'refused'];
      await into(it);
      await it.write(`${what}-name`, 'one');
      await it.press(save);
      await it.out(1);
      await it.press(`#${what}-cooldown-30`);
      await it.press(save);
      await it.press(cancel);
      await it.press(again);
      await it.write(`${what}-name`, 'three');
      await it.press(save);
      await settles(it, closes, 3);
      same([now(it.at.room), it.at.sent.length], [{ ...start, name: 'three' }, 3], 'what is stored');
      await heard(it, new RegExp(`${named(`${what} cooldown`, 'refused').source}$`));
    };
CASES['about and tab title: both refused after settings is closed: both are told'] = async (it) => {
  await starts(it, 'about', ['refused', 'refused']);
  await it.into('about', 'group-tab-title');
  await it.type('group-tab-title', 'two');
  await it.keys('Enter');
  await it.out(2);
  await settles(it, true, 1);
  await it.answer();
  await heard(it, /^about and tab title not saved not allowed$/);
};
const LEFT_FOR = ['home', 'another group', 'own profile'];
const leftWith = async (it, what, ends, to) => {
  const [tab, id, , row] = FIELDS[what];
  it.at.ends = ends;
  await it.fromList();
  await it.into(tab, id, row);
  await it.type(id, 'two');
  await it.keys('Enter');
  await it.out(1);
  await it.leaves();
  await it.goes(to);
};
for (const what of ['about', 'channel name'])
  for (const to of LEFT_FOR) {
    for (const [i, end] of ['refused', 'banned', 'deleted', 'turned down'].entries())
      CASES[`${what}: ${end} after the group was left for ${to}: told once, with the name of the group`] = async (it) => {
        await leftWith(it, what, [end], to);
        const path = it.path();
        await it.answer();
        await heard(it, new RegExp(`^garden · ${what} not saved${ENDS[end].says.source}`));
        same(await it.notices(), 1, 'how many notices');
        await closes(it, (i + LEFT_FOR.indexOf(to)) % 2 ? 'escape' : 'ok', path);
      };
    CASES[`${what}: stored after the group was left for ${to}: nothing is told`] = async (it) => {
      await leftWith(it, what, [null], to);
      await it.answer();
      await wait(300);
      same([await it.said(), await it.notices(), STORED[what](it.at.room)], ['', 0, `${FIELDS[what][2]}two`], 'what is told and stored');
    };
  }
for (const to of LEFT_FOR)
  CASES[`channel deleted while its save waits and the group was left for ${to}: told once, in plain words`] = async (it) => {
    await it.fromList();
    await it.into('channels', 'channel-name', 'channel-open-music');
    await it.type('channel-name', 'two');
    await it.keys('Enter');
    await it.out(1);
    await it.press('#channel-cooldown-30');
    await it.press('#channel-save');
    await it.leaves();
    await it.goes(to);
    const path = it.path();
    it.at.ends = [];
    await it.answer(() => it.at.room.channels.pop());
    await heard(it, /^garden · channel cooldown not saved the channel is gone$/);
    await closes(it, 'ok', path);
  };
const WAITS = {
  'its own refusal': [(it) => it.moss('/api/groups/moss/about'), 'about not saved', 'too long'],
  'its action error': [(it) => it.moss('/api/groups/moss/channels'), 'not added', 'name taken'],
  'a late refusal of the group left': [(it) => it.answer(), 'garden · about not saved', 'not allowed']
};
for (const [one, [first, name, why]] of Object.entries(WAITS))
  for (const [two, [second, nameNext, whyNext]] of Object.entries(WAITS))
    for (const [how, howNext] of one === two ? [] : [['ok', 'escape'], ['escape', 'ok']])
      CASES[`on another group ${one}, then ${two}, closed by ${how}: one notice at a time, each in its own words`] = async (it) => {
        await leftWith(it, 'about', ['refused'], 'another group');
        await it.settings();
        await it.into('about', 'group-about');
        await it.type('group-about', 'two');
        await it.keys('Enter');
        await it.press('#manage-tab-channels');
        await it.press('#manage-channel-add');
        await it.mossHeld(2);
        await it.press('#group-manage-close');
        await it.gone('group-manage');
        const path = it.path();
        await first(it);
        await second(it);
        await it.named(name, why);
        await (how === 'ok' ? it.press(`${TOLD}-ok`) : it.keys('Escape'));
        await heard(it, new RegExp(`^${nameNext} ${whyNext}$`));
        await it.named(nameNext, whyNext);
        await closes(it, howNext, path);
      };
CASES['the longest name of a group and two fields fit in the notice after the group was left for home'] = async (it) => {
  const name = 'mossgardenmossgardenmossgardenmo';
  it.at.room.title = name;
  it.at.ends = ['refused', 'refused'];
  await it.large();
  await it.fromList();
  for (const id of ['group-about', 'group-tab-title']) {
    await it.into('about', id);
    await it.type(id, 'two');
    await it.keys('Enter');
  }
  await it.out(2);
  await it.leaves();
  await it.goes('home');
  await it.answer();
  await it.answer();
  await heard(it, new RegExp(`^${name} · about and tab title not saved not allowed$`));
  same(await it.fits(), true, 'the notice fits');
};
for (const what of ['about', 'channel name']) {
  CASES[`${what}: refused after the group was left and opened again: told once, without its name`] = async (it) => {
    await leftWith(it, what, ['refused'], 'home');
    await it.press('a[href^="/groups/garden"]:visible >> nth=0');
    await it.room();
    const path = it.path();
    await it.answer();
    await heard(it, new RegExp(`^${what} not saved not allowed$`));
    await closes(it, 'ok', path);
    await it.leaves(true);
    await wait(300);
    same([await it.said(), await it.notices()], ['', 0], 'after the page was left');
  };
  CASES[`${what}: refused while somebody else is logged in: nothing is told`] = async (it) => {
    await leftWith(it, what, ['refused'], 'home');
    await it.becomes('pal1');
    await it.answer();
    await wait(300);
    same([await it.said(), await it.notices()], ['', 0], 'at home');
    await it.goes('another group');
    same([await it.said(), await it.notices()], ['', 0], 'on another group');
  };
}
CASES['name: typing on while a save that changes nothing is answered'] = async (it) => {
  it.at.title = 'garden';
  await it.into('about', 'group-name');
  await it.type('group-name', 'two');
  await it.keys('Enter');
  await it.out(1);
  await it.type('group-name', 'more');
  await it.answer();
  same(await it.field('group-name'), 'gardentwomore[]', 'the field');
};
CASES['name and badge: a stored one locks the field'] = async (it) => {
  await it.into('about', 'group-name');
  await it.type('group-name', 'two');
  await it.keys('Enter');
  await it.out(1);
  await it.answer();
  await it.into('about', 'group-badge');
  await it.type('group-badge', 'A');
  await it.keys('Enter');
  await it.out(1);
  await it.answer();
  same([await it.field('group-name'), await it.field('group-badge')].map((one) => one.replace(/[[\]]/g, '')), ['gardentwo left shut', 'GRA left shut'], 'both fields');
};
for (const [what, tab, id] of [['filter word', 'automod', 'automod-word'], ['ban', 'bans', 'ban-name']])
  CASES[`${what}: typing on while it is added`] = async (it) => {
    await it.into(tab, id);
    await it.type(id, 'weeds');
    await it.keys('Enter');
    await it.out(1);
    await it.type(id, 'two');
    await it.answer();
    same([await it.field(id), it.at.sent], ['weedstwo[]', ['weeds']], 'the field and what was sent');
    await it.keys('Enter');
    await it.out(1);
    await it.answer();
    same([await it.field(id), it.at.sent], ['[]', ['weeds', 'weedstwo']], 'after the second one');
  };
for (const [what, id, before, news] of [['about', 'group-about', 'a place to talk', (words) => ['about', { about: words }]], ['tab title', 'group-tab-title', '', (words) => ['tab_title', { tab_title: words }]]])
  CASES[`${what}: somebody else saves it while you type`] = async (it) => {
    await it.into('about', id);
    await it.type(id, 'two');
    it.at.news(...news('theirs'));
    await wait(200);
    same(await it.field(id), `${before}two[]`, 'the field while typing');
    await it.keys('Backspace', 'Backspace', 'Backspace');
    await it.press('#group-name');
    same(await it.field(id).then((one) => one.replace(/[[\]]/g, '')), 'theirs left', 'the field left unchanged');
    same(it.at.sent, [], 'what was sent');
  };
CASES['channel name: somebody else renames it while you type'] = async (it) => {
  await it.into('channels', 'channel-name', 'channel-open-music');
  await it.type('channel-name', 'two');
  it.at.news('channel_renamed', { channel: 'music', name: 'songs', uid: 'u2' });
  await wait(200);
  await it.type('channel-name', 'more');
  same(await it.field('channel-name'), 'musictwomore[]', 'the field');
};

const pane = (it, act, by) => it.page.evaluate(([act, by]) => {
  const line = document.getElementById('group-manage-error');
  const box = line.parentElement;
  const { paddingTop, lineHeight, fontSize } = getComputedStyle(line);
  const letters = () => line.getBoundingClientRect().top - box.getBoundingClientRect().top + parseFloat(paddingTop) + (parseFloat(lineHeight) - parseFloat(fontSize)) / 2;
  if (act === 'top') box.scrollTop = 0;
  if (act === 'end') box.scrollTop = box.scrollHeight;
  if (act === 'hides') box.scrollTop += letters() + by;
  return Math.round(box.scrollTop);
}, [act, by]);
const seen = (it) => it.page.evaluate(() => {
  const text = (id) => document.getElementById(id)?.textContent.trim() ?? '';
  const front = [...document.querySelectorAll('dialog[open]')].filter((el) => el.id !== 'group-manage');
  return { line: document.querySelector('p#group-manage-error')?.textContent.trim() ?? '', notices: front.map((el) => [text(`${el.id}-title`), text(`${el.id}-message`)].filter(Boolean).join(': ')), settings: document.getElementById('group-manage')?.open === true };
});
const sees = async (it, line, notices, what) => {
  const want = { line, notices, settings: true };
  const end = Date.now() + 3000;
  while (JSON.stringify(await seen(it)) !== JSON.stringify(want) && Date.now() < end) await wait(30);
  await wait(200);
  same(await seen(it), want, what);
};
const listens = (it) => it.page.evaluate(() => {
  const words = () => new Map([...document.querySelectorAll('[role=alert], [role=status], [aria-live]')].filter((el) => el.getAttribute('aria-live') !== 'off').map((el) => [el, el.textContent.replace(/\s+/g, ' ').trim()]));
  window.told = [];
  window.within = document.activeElement;
  let was = words();
  new MutationObserver(() => {
    const now = words();
    for (const [el, says] of now) if (says && was.get(el) !== says) window.told.push(says);
    was = now;
  }).observe(document, { attributes: true, characterData: true, childList: true, subtree: true });
  document.addEventListener('focusin', ({ target }) => {
    const notice = target.closest('dialog');
    if (notice && notice.id !== 'group-manage' && !notice.contains(window.within)) window.told.push([notice.querySelector('h2'), document.getElementById(`${notice.id}-message`)].map((el) => el?.textContent.trim()).filter(Boolean).join(' '));
    window.within = target;
  });
});
const toldSince = (it) => it.page.evaluate(() => window.told.splice(0));
const DENIED = 'not allowed';
const NAMED = 'about not saved: not allowed';
const ABOUT = 'group-about';
const typesAbout = async (it, ends, then = 'more') => {
  it.at.ends = ends;
  await it.into('about', ABOUT);
  await it.type(ABOUT, 'two');
  await it.keys('Enter');
  await it.out(1);
  if (then) await it.type(ABOUT, then);
  await listens(it);
};
const twoFail = async (it) => {
  await typesAbout(it, ['refused', 'broken'], '');
  await it.into('about', 'group-tab-title');
  await it.type('group-tab-title', 'one');
  await it.keys('Enter');
  await it.out(2);
};
const switches = (it) => it.page.evaluate(() => document.getElementById('group-adult').click());
const BOTH = 'about and tab title not saved: not allowed, server trouble';
const PLACES = {
  'the end: a notice and the line, told once, the next press clears both': async (it) => {
    await typesAbout(it, ['refused']);
    await pane(it, 'end');
    await it.answer();
    await sees(it, DENIED, [NAMED], 'the line and the notices');
    const at = await pane(it);
    same(await toldSince(it), ['about not saved not allowed'], 'what a screen reader is told');
    await it.type(ABOUT, 'x');
    await wait(1100);
    await it.keys('Escape');
    await sees(it, DENIED, [], 'after escape');
    same([await it.field(ABOUT), await pane(it), await toldSince(it)], ['a place to talktwomorex[]', at, []], 'the field, the place and what is told after escape');
    await pane(it, 'top');
    await sees(it, DENIED, [], 'scrolled up');
    await it.keys('Enter');
    await it.out(1);
    await sees(it, '', [], 'after the next press');
    await it.answer();
    same([it.at.room.about, await toldSince(it)], ['a place to talktwomorex', []], 'what is stored and told');
  },
  'the end, the color: a notice in front, ok closes only it': async (it) => {
    it.at.ends = ['refused'];
    await it.press('#manage-tab-about');
    await it.press('[data-swatch="#f85149"]');
    await it.press('#group-color-save');
    await it.out(1);
    await listens(it);
    await pane(it, 'end');
    await it.answer();
    await sees(it, DENIED, ['color not saved: not allowed'], 'the line and the notices');
    const at = await pane(it);
    same(await toldSince(it), ['color not saved not allowed'], 'what a screen reader is told');
    await it.press('#group-manage-notice-ok');
    await sees(it, DENIED, [], 'after ok');
    same([await pane(it), await toldSince(it), await it.color()], [at, [], '#f85149'], 'the place, what is told and the color');
  },
  'the top: the line and no notice, told once': async (it) => {
    await typesAbout(it, ['refused']);
    await pane(it, 'top');
    await it.answer();
    await sees(it, DENIED, [], 'the line and the notices');
    same([await toldSince(it), await it.field(ABOUT)], [[DENIED], 'a place to talktwomore[]'], 'what a screen reader is told and the field');
    await pane(it, 'end');
    await sees(it, DENIED, [], 'scrolled down afterwards');
    same(await toldSince(it), [], 'what is told after scrolling');
  },
  'the end, two presses refused: named in the notice and in the line': async (it) => {
    await typesAbout(it, ['refused', 'refused']);
    await it.keys('Enter');
    await pane(it, 'end');
    await it.answer();
    await it.out(1);
    await it.answer();
    await sees(it, 'about not saved: not allowed', ['about not saved: not allowed'], 'the line and the notices');
    same(await toldSince(it), ['about not saved not allowed'], 'what a screen reader is told');
  }
};
const ONCE = {
  'the line just whole: no notice': async (it) => {
    await typesAbout(it, ['refused']);
    await pane(it, 'top');
    await pane(it, 'hides', 0);
    await it.answer();
    await sees(it, DENIED, [], 'the line and the notices');
  },
  'the line half cut: a notice': async (it) => {
    await typesAbout(it, ['refused']);
    await pane(it, 'top');
    await pane(it, 'hides', 6);
    await it.answer();
    await sees(it, DENIED, [NAMED], 'the line and the notices');
  },
  'the end, broken: a notice': async (it) => {
    await typesAbout(it, ['broken']);
    await pane(it, 'end');
    await it.answer();
    await sees(it, 'server trouble', ['about not saved: server trouble'], 'the line and the notices');
  },
  'the end, cut: a notice': async (it) => {
    await typesAbout(it, ['cut']);
    await pane(it, 'end');
    await it.answer();
    const { line } = await seen(it);
    if (!line) throw new Error('the line is empty');
    await sees(it, line, [`about not saved: ${line}`], 'the line and the notices');
  },
  'the end, no answer: a notice': async (it) => {
    await typesAbout(it, ['refused']);
    await pane(it, 'end');
    await wait(NO_ANSWER_MS);
    await sees(it, 'no answer', ['about not saved: no answer'], 'the line and the notices');
  },
  'the end, a switch that is not stored: a notice': async (it) => {
    await it.press('#manage-tab-about');
    await pane(it, 'end');
    await it.press('#group-adult');
    await sees(it, 'http 404', ['not saved: http 404'], 'the line and the notices');
  },
  'the end, two fields refused: one notice and one line': async (it) => {
    await twoFail(it);
    await pane(it, 'end');
    await it.answer();
    await sees(it, DENIED, [NAMED], 'after the first answer');
    await it.answer();
    await sees(it, BOTH, [BOTH], 'after the second answer, the notice still up');
    await wait(1100);
    await it.keys('Escape');
    await sees(it, BOTH, [], 'after escape');
  },
  'a switch refused in sight, then a field out of sight: the notice names the field as the line does': async (it) => {
    await typesAbout(it, ['refused']);
    await pane(it, 'top');
    await switches(it);
    await sees(it, 'http 404', [], 'after the switch');
    await pane(it, 'end');
    await it.answer();
    await sees(it, `http 404, ${NAMED}`, [NAMED], 'after the field');
  },
  'the end, a switch and a field refused: one notice after the other, the field by name': async (it) => {
    await typesAbout(it, ['refused']);
    await pane(it, 'end');
    await switches(it);
    await sees(it, 'http 404', ['not saved: http 404'], 'after the switch');
    await it.answer();
    await sees(it, `http 404, ${NAMED}`, ['not saved: http 404'], 'after the field');
    await it.press('#group-manage-notice-ok');
    await sees(it, `http 404, ${NAMED}`, [NAMED], 'after ok');
  },
  'two fields refused, the first in sight, the second not: one notice': async (it) => {
    await twoFail(it);
    await pane(it, 'top');
    await it.answer();
    await sees(it, DENIED, [], 'after the first answer');
    await pane(it, 'end');
    await it.answer();
    await sees(it, BOTH, [BOTH], 'after the second answer');
  },
  'the end, the window made narrow and wide again: one notice, and none once it is closed': async (it) => {
    await typesAbout(it, ['refused']);
    await pane(it, 'end');
    await it.answer();
    await sees(it, DENIED, [NAMED], 'the line and the notices');
    for (const width of [390, 1280]) {
      await it.page.setViewportSize({ width, height: 700 });
      await sees(it, width === 390 ? '' : DENIED, [NAMED], `${width} wide`);
    }
    await wait(1100);
    await it.keys('Escape');
    await sees(it, DENIED, [], 'after escape');
    for (const width of [390, 1280]) {
      await it.page.setViewportSize({ width, height: 700 });
      await sees(it, width === 390 ? '' : DENIED, [], `closed, ${width} wide`);
    }
  }
};
const MEMBERS = ['fo3', 'pal1', 'pal2', 'pal3', 'pal4', 'pal5', 'pal6', 'pal7', 'pal8'].map((name) => ({ name, owner: false, avatar: null, joined: 1700000000000, roles: name === 'pal2' ? [{ id: 'r1', name: 'helpers', color: '#f85149' }] : [], timeout: name === 'pal1' ? 4000000000 : null }));
const PRESSES = {
  'a kick': ['not kicked', 'members', ['[aria-label="kick fo3"]']],
  'a ban': ['not banned', 'members', ['[aria-label="ban fo3"]'], 'refused'],
  'a timeout': ['not saved', 'members', ['[aria-label="time fo3 out"]', '[role=menuitem]']],
  'a lifted timeout': ['not saved', 'members', ['#timeout-lift-pal1']],
  'a role given': ['not saved', 'members', ['[aria-label="give fo3 a role"]', '[role=menuitem]']],
  'a role taken': ['not saved', 'members', ['[aria-label="take helpers from pal2"]']],
  'the order of the members': ['not saved', 'members', ['#member-order-newest']],
  'a transfer': ['not transferred', 'members', ['#transfer-owner-fo3', '#transfer-owner-fo3-confirm-yes']],
  'a new channel': ['not added', 'channels', ['#manage-channel-add']],
  'a deleted channel': ['not deleted', 'channels', ['#channel-open-music', '#channel-delete', '#manage-channel-delete-music-yes']],
  'a new role': ['not added', 'roles', ['#role-add']],
  'a deleted role': ['not deleted', 'roles', ['#role-row-r1', '#role-delete']],
  'a switch': ['not saved', 'about', ['#group-adult']]
};
const pressed = ([what, tab, presses, end]) => async (it, phone) => {
  if (end) it.at.ends = [end];
  const why = end ? DENIED : 'http 404';
  await it.press(`#manage-tab-${tab}`);
  for (const [i, selector] of presses.entries()) {
    await it.page.locator(selector).first().waitFor();
    if (i === presses.length - 1) {
      await wait(NEXT_TAP_MS);
      if (!phone) await pane(it, 'end');
      await listens(it);
    }
    if (phone) await it.press(`${selector} >> nth=0`);
    else await it.page.evaluate((selector) => document.querySelector(selector).click(), selector);
  }
  if (end) {
    await it.out(1);
    await it.answer();
  }
  await sees(it, phone ? '' : why, [`${what}: ${why}`], 'the line and the notices');
  same(await toldSince(it), [`${what} ${why}`], 'what a screen reader is told');
  await it.press(phone ? '#group-manage-error-ok' : '#group-manage-notice-ok');
  await sees(it, phone ? '' : why, [], 'after ok');
  same(await toldSince(it), [], 'what is told after ok');
};
const menu = (label, pick) => async (it) => {
  await it.press(`button[aria-label="${label}"]`);
  const item = `[role=menuitem][data-pick="${pick}"]`;
  await it.page.locator(item).waitFor();
  await it.press(item);
};
const on = (selector) => (it) => it.press(selector);
const steps = (...selectors) => async (it) => {
  for (const selector of selectors) await it.press(selector);
};
const ASKS = {
  'server privacy': { tab: 'about', go: on('#room-private'), says: 'not saved', stored: ({ room }) => room.public === false },
  'nsfw switch': { tab: 'about', go: on('#group-adult'), says: 'not saved', stored: ({ room }) => room.adult === true, shows: '#group-adult[aria-checked=true], #group-adult:checked' },
  'lift the nsfw lock': { tab: 'about', set: ({ room }) => Object.assign(room, { admin: true, adult_locked: true }), go: on('#group-adult-unlock'), says: 'not saved', stored: ({ room }) => !room.adult_locked, hides: '#group-adult-unlock' },
  'sort members': { tab: 'members', go: on('#member-order-newest'), says: 'not saved', stored: ({ room }) => room.member_order === 'newest', shows: '#member-order-newest[aria-checked=true]' },
  'add a channel': { tab: 'channels', go: on('#manage-channel-add'), busy: true, says: 'not added', stored: ({ room }) => room.channels.length === 3, shows: '#channel-form' },
  'add a voice channel': { tab: 'channels', go: on('#manage-voice-add'), busy: true, says: 'not added', stored: ({ room }) => room.channels.length === 3, shows: '#channel-form' },
  'move a channel': {
    tab: 'channels',
    go: async (it) => {
      await it.page.locator('#channel-drag-music').focus();
      await it.keys('Space', 'ArrowUp', 'Space');
    },
    busy: true,
    says: 'not saved',
    stored: ({ room }) => room.channels[0].name === 'music',
    shows: '#manage-channels li:first-child[data-channel=music], [data-channel=music]:first-child'
  },
  'delete a channel': { tab: 'channels', go: steps('#channel-open-music', '#channel-delete', '#manage-channel-delete-music-yes'), says: 'not deleted', stored: ({ room }) => room.channels.length === 1, hides: '[data-channel=music]' },
  'add a role': { tab: 'roles', go: on('#role-add'), busy: true, says: 'not added', stored: ({ room }) => room.roles.length === 3, shows: '#role-form' },
  'delete a role': { tab: 'roles', go: steps('#role-row-r1', '#role-delete'), busy: true, says: 'not deleted', stored: ({ room }) => room.roles.length === 1, hides: '#role-form' },
  'give a role': { tab: 'members', go: menu('give pal1 a role', 'r2'), says: 'not saved', stored: ({ room }) => room.holders.r2?.includes('pal1') === true, shows: '[data-member=pal1] [data-held=keepers]' },
  'take a role': { tab: 'members', go: on('[aria-label="take helpers from pal1"]'), says: 'not saved', stored: ({ room }) => room.holders.r1.length === 0, hides: '[data-member=pal1] [data-held=helpers]' },
  'time a member out': { tab: 'members', go: menu('time pal1 out', '600'), says: 'not saved', stored: ({ lists }) => lists.timeouts[0].name === 'pal1', shows: '#timeout-lift-pal1' },
  'lift a timeout in members': { tab: 'members', go: on('#timeout-lift-pal2'), says: 'not lifted', stored: ({ lists }) => lists.timeouts.length === 0, hides: '#timeout-lift-pal2' },
  kick: { tab: 'members', go: on('[aria-label="kick pal1"]'), says: 'not kicked', stored: ({ room }) => room.roster.length === 3, hides: '[data-member=pal1]' },
  'ban a member': { tab: 'members', go: on('[aria-label="ban pal1"]'), says: 'not banned', stored: ({ lists }) => lists.bans[0]?.name === 'pal1', hides: '[data-member=pal1]' },
  'transfer the group': { tab: 'members', go: steps('#transfer-owner-pal1', '#transfer-owner-pal1-confirm-yes'), says: 'not transferred', stored: ({ room }) => !room.owner, hides: '#transfer-owner-pal1' },
  'remove an owner': { tab: 'members', go: on('[aria-label="remove fo3 as owner"]'), says: 'not saved', stored: ({ room }) => !room.roster.find(({ name }) => name === 'fo3').owner, hides: '[aria-label="remove fo3 as owner"]' },
  'lift a timeout': { tab: 'timeouts', go: on('#timeouts-lift-pal2'), says: 'not lifted', stored: ({ lists }) => lists.timeouts.length === 0, hides: '#timeouts-lift-pal2' },
  'extend a timeout': { tab: 'timeouts', go: menu('extend pal2', '3600'), says: 'not extended', stored: ({ lists }) => lists.timeouts[0]?.until > Date.now() / 1000 + 5000 },
  'ban a name': {
    tab: 'bans',
    go: async (it) => {
      await it.write('ban-name', 'pal1');
      await it.keys('Enter');
    },
    busy: true,
    says: 'not banned',
    stored: ({ lists }) => lists.bans[0]?.name === 'pal1',
    shows: '#bans-unban-pal1'
  },
  unban: { tab: 'bans', go: steps('#bans-unban-moss', '#unban-confirm-yes'), busy: true, says: 'not unbanned', stored: ({ lists }) => lists.bans.length === 0, hides: '#bans-unban-moss' },
  'approve an ask': { tab: 'bans', go: on('#request-approve-fo4'), busy: true, says: 'not approved', stored: ({ lists, room }) => lists.asks.length === 0 && room.roster.length === 5, hides: '#request-approve-fo4' },
  'deny an ask': { tab: 'bans', go: on('#request-deny-fo4'), busy: true, says: 'not denied', stored: ({ lists }) => lists.asks.length === 0, hides: '#request-deny-fo4' },
  'rename an emote': {
    tab: 'emotes',
    go: async (it) => {
      await it.press('[data-emote-id=e1]');
      await it.press('#emote-view-rename');
      await it.write('emote-rename-e1', 'hello');
      await it.press('#emote-rename-save');
    },
    again: async (it) => {
      await it.press('#emote-view-rename');
      await it.write('emote-rename-e1', 'hello');
      await it.press('#emote-rename-save');
    },
    says: 'not saved',
    stored: ({ lists }) => lists.emotes[0].name === 'hello',
    shows: '[data-emote=hello]'
  },
  'delete an emote': { tab: 'emotes', go: steps('[data-emote-id=e1]', '#emote-view-delete', '#emote-delete-confirm-yes'), says: 'not deleted', stored: ({ lists }) => lists.emotes.length === 0, hides: '[data-emote-id=e1]' },
  'remove a filter word': { tab: 'automod', go: steps('#automod-remove-weeds', '#automod-remove-confirm-yes'), busy: true, says: 'not removed', stored: ({ lists }) => lists.words.length === 0, hides: '#automod-remove-weeds' },
  'new invite': { crowd: 'private', tab: 'invites', go: on('#invite-create'), says: 'not made', stored: ({ lists }) => lists.invites.length === 2, shows: '[data-invite=new]' },
  'revoke an invite': { crowd: 'private', tab: 'invites', go: on('#invite-revoke-abc'), says: 'not revoked', stored: ({ lists }) => lists.invites[0].revoked, hides: '[data-invite=abc]' },
  'delete the group': {
    tab: 'about',
    go: async (it) => {
      if (!(await it.page.locator('#room-delete-ask').isVisible())) await it.press('#group-manage-back');
      await it.press('#room-delete-ask');
      await it.press('#room-delete-input');
      await it.page.keyboard.type((await it.page.locator('#room-delete-phrase').innerText()).trim());
      await it.press('#room-delete-yes');
    },
    busy: true,
    says: 'not deleted',
    stored: ({ deleted }) => deleted === true,
    hides: '#group-manage'
  }
};
const GIVEN_UP_MS = 3500;
const PATIENT_MS = 8000;
const tells = (it) => it.page.evaluate(() => [...new Set([...document.querySelectorAll('p#group-manage-error, dialog#group-manage-error, #group-action-error, #member-info-roles-error, #channel-make-status, #timeouts-error-dialog, #bans-error-dialog, #emote-error, #emote-error-dialog, #automod-error-dialog, #room-leave-confirm-error-dialog, #group-share-error')].map((box) => box.innerText.replace(/\bok\b\s*$/, '').replace(/:/g, '').replace(/\s+/g, ' ').trim()).filter(Boolean))].join(' | '));
const within = async (read, want, what, ms = PATIENT_MS) => {
  const end = Date.now() + ms;
  let now = await read();
  while (now !== want && Date.now() < end) {
    await wait(50);
    now = await read();
  }
  same(now, want, what);
};
const presses = async (it, { tab, go }, loses) => {
  await it.page.locator('#group-manage').waitFor();
  if (await it.page.locator(`#manage-tab-${tab}`).isVisible()) await it.press(`#manage-tab-${tab}`);
  it.at.loses = loses;
  await go(it);
  await within(async () => it.at.asked.length, 1, 'what was sent');
  it.at.reads = 0;
};
const quietNow = async (it, most = 4) => {
  await wait(400);
  const { reads } = it.at;
  if (reads > most) throw new Error(`${reads} reads after one press`);
  await wait(1200);
  same(it.at.reads, reads, 'reads after it was told');
};
const ENDLESS = Object.entries(ASKS).flatMap(([what, one]) => {
  const size = { crowd: one.crowd ?? 'public', waits: GIVEN_UP_MS, set: one.set };
  return [
    [`${what}: no answer and not done: told once, a second press meanwhile is not sent`, size, async (it) => {
      await presses(it, one, 'request');
      if (!one.busy) {
        await wait(NEXT_TAP_MS);
        await (one.again ?? one.go)(it);
      }
      await within(() => tells(it), `${one.says} no answer`, 'what is told');
      same([it.at.asked.length, one.stored(it.at)], [1, false], 'what was sent and what is stored');
      await quietNow(it);
    }],
    [`${what}: no answer and done: it is shown and nothing is told`, size, async (it) => {
      await presses(it, one, 'answer');
      if (one.shows) await it.page.locator(one.shows).first().waitFor({ timeout: PATIENT_MS });
      if (one.hides) await it.page.locator(one.hides).first().waitFor({ state: 'hidden', timeout: PATIENT_MS });
      await wait(GIVEN_UP_MS);
      same([await tells(it), it.at.asked.length, one.stored(it.at)], ['', 1, true], 'what is told, sent and stored');
      await quietNow(it);
      same(await tells(it), '', 'what is told later');
    }]
  ];
});
const KICK = ASKS.kick;
ENDLESS.push(
  ['nsfw switch: no answer and told after 20 seconds', { crowd: 'public' }, async (it) => {
    await presses(it, ASKS['nsfw switch'], 'request');
    await wait(18500);
    same(await tells(it), '', 'what is told after 18.5 seconds');
    await within(() => tells(it), 'not saved no answer', 'what is told after 20 seconds');
  }],
  ['kick: no answer and the group cannot be read: told as not known', { crowd: 'public', waits: GIVEN_UP_MS }, async (it, phone) => {
    await presses(it, KICK, 'answer');
    it.at.readsFail = true;
    await within(() => tells(it), phone ? 'not kicked no answer' : 'no answer', 'what is told');
  }],
  ...[['request', 'told by name', 'not kicked no answer'], ['answer', 'nothing is told', '']].map(([loses, how, words]) => [
    `kick: no answer and settings closed, ${loses === 'answer' ? 'done' : 'not done'}: ${how}`,
    { crowd: 'public', waits: GIVEN_UP_MS },
    async (it) => {
      await presses(it, KICK, loses);
      await it.press('#group-manage-close');
      await it.gone('group-manage');
      if (!words) await wait(GIVEN_UP_MS + 1000);
      await within(() => tells(it), words, 'what is told');
    }
  ])
);
const KICKED_FOR = { crowd: 'public', waits: 12000 };
const kickedThenLeft = async (it, loses, to) => {
  await it.fromList();
  await presses(it, KICK, loses);
  await it.leaves();
  await it.goes(to);
  same(await it.said(), '', 'what is told before the wait is over');
};
ENDLESS.push(
  ...LEFT_FOR.map((to) => [`kick: no answer and not done, the group was left for ${to}: told once, with the name of the group`, KICKED_FOR, async (it) => {
    await kickedThenLeft(it, 'request', to);
    const path = it.path();
    await within(() => tells(it), 'garden · pal1 not kicked no answer', 'what is told', 14000);
    same([await it.notices(), it.at.asked.length], [1, 1], 'how many notices and requests');
    await closes(it, 'ok', path);
  }]),
  ['kick: no answer and done, the group was left for home: nothing is told', KICKED_FOR, async (it) => {
    await kickedThenLeft(it, 'answer', 'home');
    await wait(13000);
    same([await it.said(), await it.notices(), KICK.stored(it.at)], ['', 0, true], 'what is told and stored');
  }],
  ['kick: no answer and somebody else is logged in: nothing is told', KICKED_FOR, async (it) => {
    await kickedThenLeft(it, 'request', 'home');
    await it.becomes('pal1');
    await wait(13000);
    same([await it.said(), await it.notices()], ['', 0], 'what is told');
  }]
);
const MENU = '[role=menu]';
const entry = (key) => `${MENU} [data-pick="${key}"]`;
const HELD = { r1: 'helpers', r2: 'keepers' };
const HOUR = 3600;
const secsLeft = (it) => it.page.evaluate(() => /([\d:]+) left/.exec(document.getElementById('timeout-pal2')?.innerText)?.[1].split(':').reduce((sum, part) => sum * 60 + Number(part), 0) ?? 0);
const MENUS = {
  'time out': {
    tab: 'members',
    icons: ['fo3', 'pal3', 'pal4', 'pal5'].map((name) => `[aria-haspopup=menu][aria-label="time ${name} out"]`),
    keys: ['60', '600', '3600', '86400'],
    asks: (key, i) => ['POST /timeout', ['fo3', 'pal3', 'pal4', 'pal5'][i], Number(key)],
    shows: (it, key, i) => it.page.locator(`#timeout-lift-${['fo3', 'pal3', 'pal4', 'pal5'][i]}`).waitFor()
  },
  'give a role': {
    tab: 'members',
    icons: ['fo3', 'pal3'].map((name) => `[aria-haspopup=menu][aria-label="give ${name} a role"]`),
    keys: ['r1', 'r2'],
    asks: (key, i) => [`POST /roles/${key}/members`, ['fo3', 'pal3'][i], undefined],
    shows: (it, key, i) => it.page.locator(`[data-member="${['fo3', 'pal3'][i]}"] [data-held="${HELD[key]}"]`).waitFor()
  },
  extend: {
    tab: 'timeouts',
    icons: Array(3).fill('[aria-haspopup=menu][aria-label="extend pal2"]'),
    keys: ['600', '3600', '86400'],
    asks: (key, i) => ['POST /timeout', 'pal2', HOUR + [600, 4200, 90600][i]],
    shows: async (it, key, i) => {
      const left = await secsLeft(it);
      const want = HOUR + [600, 4200, 90600][i];
      if (left > want + 2 || left < want - 60) throw new Error(`the row says ${left} seconds left, not ${want}`);
    }
  }
};
const menuOpens = async (it, { tab }) => {
  const asked = [];
  const now = () => Math.floor(Date.now() / 1000);
  let until = now() + HOUR;
  const reply = (route, body) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await it.context.route(/\/garden\/timeouts(\?|$)/, (route) => reply(route, { items: [{ name: 'pal2', avatar: null, until, reason: '', by: 'ann', member: true, created_at: 1 }], next_cursor: null, total: 1 }));
  await it.context.route(/\/garden\/(timeout|roles\/r\d\/members)$/, async (route) => {
    const { name, seconds } = route.request().postDataJSON();
    const path = new URL(route.request().url()).pathname.replace('/api/groups/garden', '');
    asked.push([`${route.request().method()} ${path}`, name, seconds]);
    const id = path.split('/')[2];
    if (id) it.at.news('held', { who: name, role: { id, name: HELD[id], color: '#f85149' } });
    else {
      until = now() + seconds;
      it.at.news('timeout', { who: name, until });
    }
    await reply(route, null);
  });
  await it.press(`#manage-tab-${tab}`);
  return asked;
};
const near = (now, want, what) => {
  if (now.length !== want.length) throw new Error(`${what}: ${JSON.stringify(now)}, not ${JSON.stringify(want)}`);
  for (const [i, [way, name, seconds]] of want.entries()) {
    const [w, n, s] = now[i];
    if (w !== way || n !== name || (seconds !== undefined && (s > seconds || s < seconds - 60))) throw new Error(`${what}: ${JSON.stringify(now)}, not ${JSON.stringify(want)}`);
  }
};
const inTime = async (check) => {
  for (const end = Date.now() + 4000; ; await wait(50)) {
    try {
      return await check();
    } catch (e) {
      if (Date.now() > end) throw e;
    }
  }
};
const menuShut = (it, what) => inTime(async () => same(await it.page.locator(MENU).count(), 0, `menus open ${what}`));
const byKeys = async (it, icon) => {
  await it.page.locator(icon).focus();
  await it.keys('Enter');
  await it.page.locator(MENU).waitFor();
  await inTime(async () => same(await it.page.evaluate((menu) => !!document.activeElement.closest(menu), MENU), true, 'the focus is in the menu'));
};
const picks = (menu, before = async () => undefined, opens = (it, icon) => it.press(icon)) => async (it) => {
  const asked = await menuOpens(it, menu);
  for (const [i, key] of menu.keys.entries()) {
    await opens(it, menu.icons[i]);
    await it.page.locator(entry(key)).waitFor();
    await before(it, key);
    await it.press(entry(key));
    const sent = () => near(asked, menu.keys.slice(0, i + 1).map(menu.asks), `what was sent after ${key}`);
    await inTime(sent);
    await inTime(() => menu.shows(it, key, i));
    await menuShut(it, `after ${key}`);
    await wait(400);
    sent();
  }
};
const leaves = (menu) => async (it, phone) => {
  const asked = await menuOpens(it, menu);
  const [icon] = menu.icons;
  const opens = async () => {
    await it.press(icon);
    await it.page.locator(MENU).waitFor();
    await wait(NEXT_TAP_MS);
  };
  await opens();
  await it.press(icon);
  await wait(400);
  await menuShut(it, 'after a second press on the icon');
  if (!phone) await it.page.mouse.move(800, 640);
  await opens();
  if (phone) await it.page.touchscreen.tap(195, 830);
  else await it.page.mouse.click(800, 640);
  await wait(400);
  await menuShut(it, 'after a press beside it');
  for (const key of ['Escape', 'Tab']) {
    await byKeys(it, icon);
    await it.keys('ArrowUp', key);
    await wait(400);
    await menuShut(it, `after ${key}`);
    if (key === 'Escape') same(await it.page.evaluate((icon) => document.activeElement === document.querySelector(icon), icon), true, 'the focus is back on the icon');
  }
  same(asked, [], 'what was sent');
};
const slowly = (it) => it.page.evaluate((menu) => document.querySelector(menu).addEventListener('pointerleave', () => {
  const end = performance.now() + 400;
  while (performance.now() < end);
}, { once: true }), MENU);
const MENU_ROWS = Object.entries(MENUS).flatMap(([name, menu]) => [false, true].flatMap((phone) => [
  [`the menu ${name}: a press on each entry is sent once and seen in the row`, { members: MEMBERS }, picks(menu), phone],
  [`the menu ${name}: an arrow key first, then a press on an entry`, { members: MEMBERS }, picks(menu, (it) => it.keys('ArrowDown'), byKeys), phone],
  [`the menu ${name}: a press on its icon or beside it, escape and tab close it and send nothing`, { members: MEMBERS }, leaves(menu), phone],
  ...(phone ? [[`the menu ${name}: a press the page is slow to take is sent once`, { members: MEMBERS }, picks(menu, slowly), phone]] : [])
]));
const fromLine = (action) => async (it) => {
  const item = it.page.locator('[role=menuitem]').getByText(action, { exact: true });
  for (let i = 0; i < 20 && !(await item.isVisible()); i += 1) {
    await it.page.evaluate(() => [...document.querySelectorAll('#chat-lines [data-line-actions] button[aria-label="more"]')].at(-1)?.click());
    await wait(300);
  }
  await item.click();
  const yes = `#mod-${action.split(' ')[0]}-yes`;
  await it.page.locator(yes).waitFor();
  await wait(NEXT_TAP_MS);
  await it.press(yes);
};
const drawer = async (it) => {
  if (await it.page.locator('[data-member=pal1]').isVisible()) return;
  await it.press('#group-drawer-open');
  await wait(400);
};
const fromCard = (action, yes) => async (it) => {
  await drawer(it);
  await it.page.mouse.move(200, 5);
  await it.page.locator('[data-member=pal1]').hover();
  await it.page.locator(`[data-card-action="${action}"]`).click();
  if (!yes) return;
  await it.page.locator(yes).waitFor();
  await wait(NEXT_TAP_MS);
  await it.press(yes);
};
const inCall = (muted) => ({ room }) => {
  room.channels.push({ name: 'talk', uid: 'u3', kind: 'voice', about: '', cooldown: 0, hidden: false, can_delete: true, can_edit: true });
  room.voice = { talk: [{ name: 'pal1', uid: 'p1', since: 1, avatar: null, ...(muted && { muted: true }) }] };
};
const FROM_CHAT = {
  kick: { go: fromLine('kick'), says: 'not kicked', stored: ({ room }) => room.roster.length === 3, gone: '[data-member=pal1]' },
  timeout: { go: fromLine('timeout'), says: 'not saved', stored: ({ lists }) => lists.timeouts[0].name === 'pal1' },
  ban: { go: fromLine('ban'), says: 'not banned', stored: ({ lists }) => lists.bans[0]?.name === 'pal1', gone: '[data-member=pal1]' },
  'delete a message': { go: fromLine('delete message'), says: 'not deleted', stored: ({ lists }) => lists.lines.length === 1, gone: '#chat-lines >> text=words number 2' },
  mute: { go: fromCard('mute', '#mod-mute-yes'), set: inCall(false), says: 'not muted', stored: ({ room }) => room.voice.talk[0].muted === true },
  unmute: { go: fromCard('unmute'), set: inCall(true), says: 'not unmuted', stored: ({ room }) => room.voice.talk[0].muted !== true },
  disconnect: { go: fromCard('disconnect', '#mod-disconnect-yes'), set: inCall(false), says: 'not disconnected', stored: ({ room }) => !room.voice.talk },
  'take a role': {
    go: async (it) => {
      await fromCard('info')(it);
      await it.page.locator('#member-info [aria-label="take helpers from pal1"]').waitFor();
      await wait(NEXT_TAP_MS);
      await it.press('#member-info [aria-label="take helpers from pal1"]');
    },
    busy: true,
    says: 'not saved',
    stored: ({ room }) => room.holders.r1.length === 0,
    gone: '#member-info [data-role=helpers]'
  },
  'add a channel': {
    go: async (it) => {
      if (!(await it.page.locator('#group-channel-add').isVisible())) await drawer(it);
      await it.press('#group-channel-add');
      await it.page.locator('#channel-make-name').fill('extra');
      await it.page.locator('#channel-make-about').fill('the best bits');
      await it.press('#channel-make-submit');
    },
    busy: true,
    says: 'not added',
    stored: ({ room }) => room.channels.length === 3,
    gone: '#channel-make',
    opens: 6
  }
};
const chatPress = async (it, one, loses) => {
  it.at.loses = loses;
  await one.go(it);
  await within(async () => it.at.asked.length, 1, 'what was sent');
  it.at.reads = 0;
};
for (const [what, one] of Object.entries(FROM_CHAT)) {
  const size = { crowd: 'public', waits: GIVEN_UP_MS * 2, set: one.set, path: '/groups/garden' };
  ENDLESS.push(
    [`${what} outside settings: no answer and not done: told once, a second press meanwhile is not sent`, size, async (it) => {
      await chatPress(it, one, 'request');
      if (!one.busy) await one.go(it);
      await within(() => tells(it), `${one.says} no answer`, 'what is told', 14000);
      same([it.at.asked.length, one.stored(it.at)], [1, false], 'what was sent and what is stored');
      await quietNow(it);
    }],
    [`${what} outside settings: no answer and done: it is shown and nothing is told`, size, async (it) => {
      await chatPress(it, one, 'answer');
      if (one.gone) await it.page.locator(one.gone).first().waitFor({ state: 'hidden', timeout: 14000 });
      await wait(GIVEN_UP_MS * 2 + 500);
      same([await tells(it), it.at.asked.length, one.stored(it.at)], ['', 1, true], 'what is told, sent and stored');
      await quietNow(it, one.opens);
      same(await tells(it), '', 'what is told later');
    }]
  );
}
const FROM_LINE = { crowd: 'public', waits: 9000, path: '/groups/garden' };
ENDLESS.push(
  ['kick in the chat, then in settings: no answer and not done: sent once, told once', { ...FROM_LINE, waits: 12000 }, async (it) => {
    await chatPress(it, FROM_CHAT.kick, 'request');
    await it.settings();
    await it.press('#manage-tab-members');
    await it.press('[aria-label="kick pal1"]');
    await it.press('#group-manage-close');
    await it.gone('group-manage');
    await within(() => tells(it), 'not kicked no answer', 'what is told', 16000);
    same([await it.notices(), it.at.asked.length], [1, 1], 'how many notices and requests');
  }],
  ...['kick', 'ban'].map((kind) => [`${kind} in the chat, then in settings that stays open: no answer and not done: sent once, told once`, { ...FROM_LINE, waits: 12000 }, async (it) => {
    await chatPress(it, FROM_CHAT[kind], 'request');
    await it.settings();
    await it.press('#manage-tab-members');
    await it.press(`[aria-label="${kind} pal1"]`);
    const words = `not ${kind === 'kick' ? 'kicked' : 'banned'} no answer`;
    await within(() => tells(it), words, 'what is told', 16000);
    await wait(500);
    same([await tells(it), await it.page.locator('#group-action-error').count(), it.at.asked.length], [words, 0, 1], 'what is told, notices of the page and requests');
  }]),
  ['a role taken and given again in their info: no answer and the first gives up: the second stays on its way', { ...FROM_LINE, waits: 7000 }, async (it) => {
    await chatPress(it, FROM_CHAT['take a role'], 'request');
    const since = Date.now();
    await wait(3000);
    await it.press('#member-info-add-role');
    await wait(NEXT_TAP_MS);
    await it.press('[role=menuitem] >> text=helpers');
    await within(async () => it.at.asked.length, 2, 'what was sent');
    const chip = () => it.page.evaluate(() => document.querySelector('#member-info [data-role=helpers] button')?.disabled ?? null);
    same(await chip(), true, 'the role is on its way');
    await wait(since + 8000 - Date.now());
    same([await chip(), await tells(it)], [true, ''], 'the role after the first press gave up');
    await within(chip, false, 'the role after the second press ended');
    same([await tells(it), it.at.asked.length], ['', 2], 'what is told and sent');
  }],
  ['ban in the chat: no answer and not done, the group was left for home: told once, with the name of the group', FROM_LINE, async (it) => {
    await it.fromList(false);
    await chatPress(it, FROM_CHAT.ban, 'request');
    await it.leaves(true);
    await it.goes('home');
    await within(() => tells(it), 'garden · pal1 not banned no answer', 'what is told', 14000);
    same([await it.notices(), it.at.asked.length], [1, 1], 'how many notices and requests');
  }]
);
const inHead = (...selectors) => async (it) => {
  if (!(await it.page.locator(selectors[0]).isVisible())) await drawer(it);
  for (const selector of selectors) {
    await it.page.locator(selector).waitFor();
    await wait(NEXT_TAP_MS);
    await it.press(selector);
  }
};
const outsider = (more) => ({ room }) => {
  room.roster.shift();
  Object.assign(room, { ...OUTSIDE, members: 3, holders: {}, ...more });
};
const ofPrivate = (pending) => ({ public: false, join: { pending } });
const plainMember = ({ room }) => Object.assign(room, { owner: false });
const MEMBERSHIP = {
  join: { go: inHead('#group-join'), set: outsider(), says: 'not joined', stored: ({ room }) => room.mine, shows: '#room-leave' },
  'ask to join a private group': { crowd: 'private', go: inHead('#group-join'), set: outsider(ofPrivate(false)), says: 'not joined', stored: ({ room }) => room.join.pending, shows: '#group-join-pending' },
  'cancel an ask to join': { crowd: 'private', go: inHead('#group-join-cancel'), set: outsider(ofPrivate(true)), says: 'not cancelled', stored: ({ room }) => !room.join.pending, shows: '#group-join' },
  leave: { go: inHead('#room-leave', '#room-leave-confirm-yes'), set: plainMember, says: 'not left', stored: ({ room }) => !room.mine, shows: '#group-join', holds: '#room-leave-confirm-no' },
  'leave a private group': { crowd: 'private', go: inHead('#room-leave', '#room-leave-confirm-yes'), set: plainMember, says: 'not left', stored: ({ room }) => !room.mine, shows: '#group-join', only: 'once' },
  'leave as the last one': { go: inHead('#room-leave', '#room-leave-confirm-yes'), set: ({ room }) => Object.assign(room, { members: 1 }), says: 'not left', stored: ({ room }) => !room.mine, shows: '#groups-search', to: '/groups', only: 'done' },
  'share a private group': { crowd: 'private', go: inHead('#group-share-open'), says: 'not made', stored: ({ lists }) => lists.invites.length === 2, shows: '#group-share-dialog-preview', only: 'here' }
};
for (const [what, one] of Object.entries(MEMBERSHIP)) {
  const size = { crowd: one.crowd ?? 'public', waits: GIVEN_UP_MS, set: one.set, path: '/groups/garden', ready: '#group-room' };
  if (one.only !== 'done')
    ENDLESS.push([`${what}: no answer and not done: told once, sent once`, size, async (it) => {
      await chatPress(it, one, 'request');
      if (one.only !== 'here') await it.keys('Enter');
      await within(() => tells(it), `${one.says} no answer`, 'what is told');
      same([it.at.asked.length, one.stored(it.at)], [1, false], 'what was sent and what is stored');
      await quietNow(it);
    }]);
  ENDLESS.push([`${what}: no answer and done: the page shows it and nothing is told`, size, async (it) => {
    await chatPress(it, one, 'answer');
    await it.page.locator(one.shows).first().waitFor({ state: 'attached', timeout: PATIENT_MS });
    await wait(GIVEN_UP_MS);
    same([await tells(it), it.at.asked.length, one.stored(it.at), it.path()], ['', 1, true, one.to ?? '/groups/garden'], 'what is told, sent and stored, and where');
    await quietNow(it, 5);
  }]);
  if (!one.only)
    ENDLESS.push([`${what}: no answer and not done, pressed again after the page was left and opened: told once, sent once`, { ...size, waits: one.holds ? 24000 : 15000 }, async (it, phone) => {
      await it.fromList(false);
      await chatPress(it, one, 'request');
      if (one.holds) {
        await it.page.locator(`${one.holds}:enabled`).waitFor({ timeout: 13000 });
        await it.press(one.holds);
      }
      await it.leaves(true);
      if (!phone) await it.press('a[href="/groups"]:visible');
      await it.manage(false);
      await one.go(it);
      same([await tells(it), it.at.asked.length], ['', 1], 'what is told and sent before the wait is over');
      await it.page.locator('dialog[open][id$="error-dialog"], #group-action-error').first().waitFor({ timeout: 26000 });
      await wait(300);
      same([(await tells(it)).split(' | '), await it.page.locator('dialog[open][id$="error-dialog"], #group-action-error').count()], [[`${one.says} no answer`], 1], 'what is told, and how often');
      same(it.at.asked.length, 1, 'what was sent');
    }]);
}
ENDLESS.push(['leave: no answer and not done, the group was left for home: told once, with the name of the group', { ...FROM_LINE, waits: 14000, set: plainMember, ready: '#group-room' }, async (it) => {
  await it.fromList(false);
  await chatPress(it, MEMBERSHIP.leave, 'request');
  await wait(10500);
  await it.press('#room-leave-confirm-no');
  await it.leaves(true);
  await it.goes('home');
  await within(() => tells(it), 'garden · not left no answer', 'what is told', 14000);
  same([await it.notices(), it.at.asked.length], [1, 1], 'how many notices and requests');
}]);
const WIDE = [
  ...[1280, 768].flatMap((width) => [100, 125].flatMap((text) => Object.entries(PLACES).map(([name, run]) => [`${width} wide, text ${text}, scrolled to ${name}`, { width, text }, run]))),
  ...Object.entries(ONCE).map(([name, run]) => [`scrolled, ${name}`, {}, run]),
  ...Object.entries(PRESSES).flatMap(([name, press]) => [false, true].map((phone) => [`refused out of sight, ${name}: the notice says what was not done`, { height: press[1] === 'roles' ? 240 : 330, members: MEMBERS }, pressed(press), phone])),
  ...MENU_ROWS
];

const rowInk = (row) => row.querySelector('[style*="background-color"]').style.backgroundColor;
const words = (row) => row.textContent.trim();
const TWO = {
  'role name': ['roles', 'role-name', 'role-row-r1', '#role-save', ['PATCH /garden/roles/r1', { color: '#3fb950' }], '#role-row-r1', rowInk, 'rgb(63, 185, 80)', '#role-cancel', '#role-color', (field) => field.value, '#3fb950'],
  about: ['about', 'group-about', null, '#group-about ~ * button, #group-about ~ button', ['PUT /garden/about', { about: 'a place to talk' }], '#group-about', (field) => field.value, 'a place to talk'],
  'owner role': ['roles', 'owner-role-name', 'role-row-owner', '#owner-role-save', ['PUT /garden/owner-role', { name: 'boss' }], '#group-roles [data-owner]', words, 'boss', '#owner-role-cancel'],
  color: ['about', null, null, '#group-color-save', ['PUT /garden/color', { color: '#3fb950' }], '#group-color', (field) => field.value, '#3fb950'],
  'who sees a channel': ['channels', null, 'channel-open-music', '#channel-save', ['PUT /garden/channels/music/roles', { add: [], remove: ['r1'] }], '#group-manage li[data-channel="music"]', (row) => /everyone/.test(row.textContent), true, '#channel-cancel', '#channel-seers-everyone', (button) => button.ariaPressed, 'true']
};
const PICKS = { color: '[data-swatch="#f85149"]', 'who sees a channel': '#channel-role-r1' };
for (const [what, [tab, id, row, save, [path, body], place, read, theirs, cancel, part, readPart, theirPart]] of Object.entries(TWO))
  for (const how of ['enter', 'the button', 'the keys'])
    CASES[`${what}: saved with ${how}, another manager changes it before the answer`] = async (it) => {
      it.at.newsFirst = true;
      if (id) {
        await it.into(tab, id, row);
        await it.type(id, 'two');
      } else {
        await it.into(tab, row ? 'channel-name' : 'group-tab-title', row);
        await it.press(PICKS[what]);
      }
      if (how === 'the keys') await pressSave(it.page);
      else if (how === 'enter' && id) await it.keys('Enter');
      else await it.press(save);
      await it.out(1);
      await wait(100);
      it.at.theirs(path, body);
      await wait(250);
      await it.answer();
      if (part && how === 'the keys') same(await it.says(part, readPart), theirPart, 'the open form');
      if (cancel && how === 'the keys') await it.press(cancel);
      if (!cancel) await it.press('#group-name');
      same(await it.says(place, read), theirs, 'the window');
    };

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    try {
      const jobs = Object.entries(CASES)
        .filter(([name]) => ONLY.test(name))
        .flatMap(([name, run]) => [true, false].map((phone) => [name, phone, run]))
        .concat(WIDE.filter(([name]) => ONLY.test(name)).map(([name, size, run, phone = false]) => [name, phone, run, size]))
        .concat(ENDLESS.filter(([name]) => ONLY.test(name)).flatMap(([name, size, run]) => [true, false].map((phone) => [name, phone, run, size])));
      if (!jobs.length) failed += 1;
      await Promise.all(
        Array.from({ length: LANES }, async () => {
          for (let job = jobs.shift(); job; job = jobs.shift()) {
            const [name, phone, run, size = {}] = job;
            const at = `${engine}-${phone ? 390 : (size.width ?? 1280)}`;
            let it;
            try {
              it = await open(browser, phone, size);
              await run(it, phone);
              console.log(`PASS  ${at}: ${name}`);
            } catch (e) {
              failed += 1;
              console.log(`FAIL  ${at}: ${name}: ${e.message.split('\n')[0]}`);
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
