const PERMS = { appearance: true, roles: true, channels: true, kick: true, ban: true, emotes: true, filter: true };
const YEARS_AGO = 1000000000;
const OUTSIDE = { mine: false, owner: false, perms: Object.fromEntries(Object.keys(PERMS).map((power) => [power, false])), shield: null };

const ENDS = {
  refused: { answer: [403, { error: 'not allowed' }], says: / not allowed$/ },
  broken: { answer: [500, { error: 'server trouble' }], says: / server trouble$/ },
  cut: { answer: null, says: / \S+/ },
  banned: { answer: [403, { error: 'you are banned' }], says: / you are banned$/ },
  deleted: { answer: [404, { error: 'no such group' }], says: / no such group$/ },
  left: { answer: [409, { error: 'changed somewhere else', code: 'save_left' }], says: / changed somewhere else$/ },
  'turned down': { answer: [400, { error: 'too long' }], says: / too long$/ }
};

const MOSS = {
  '/api/groups/moss/about': [400, { error: 'too long' }],
  '/api/groups/moss/channels': [409, { error: 'name taken' }]
};

function site(crowd) {
  const sockets = new Set();
  const at = { held: [], sent: [], refuse: 0, ends: [], newsFirst: false, title: null, loses: null, asked: [], ids: [], reads: 0 };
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
  const channelAt = (path, uid) => {
    const named = /\/channels\/([\w-]+)/.exec(path)[1];
    return room.channels.findIndex((one) => (uid ? one.uid === uid : one.name === named));
  };
  const filter = { enabled: true, mode: 'censor', warns_before_timeout: 3, window_minutes: 10, timeout_seconds: 600, warns_before_ban: 0 };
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
    [/^PUT .*\/garden\/channels\/[\w-]+$/, ({ name, about, uid }, path) => {
      const i = channelAt(path, uid);
      const { name: channel, uid: own, about: words } = room.channels[i];
      room.channels[i] = { ...room.channels[i], name: name ?? channel, about: about ?? words };
      if (name === undefined) return ['channel_about', { channel, about }, room.channels[i]];
      room.roles = room.roles.map((role) => ({ ...role, channels: role.channels.map((one) => (one === channel ? name : one)) }));
      return ['channel_renamed', { channel, name, uid: own }, room.channels[i]];
    }],
    [/^PATCH .*\/garden\/roles\/r1$/, ({ perms, ...part }) => ((room.roles[0] = { ...room.roles[0], ...part, perms: { ...room.roles[0].perms, ...perms } }), ['role', { role: room.roles[0] }, room.roles[0]])],
    [/^PUT .*\/garden\/channels\/[\w-]+\/cooldown$/, ({ seconds, uid }, path) => {
      const i = channelAt(path, uid);
      room.channels[i] = { ...room.channels[i], cooldown: seconds };
      return ['channel_cooldown', { channel: room.channels[i].name, uid: room.channels[i].uid, cooldown: seconds }, { cooldown: seconds }];
    }],
    [/^PUT .*\/garden\/channels\/[\w-]+\/roles$/, ({ roles, add: added, add = roles, remove = room.roles.map(({ id }) => id).filter((id) => !add.includes(id)) }) => {
      const { name, hidden: wasHidden = false } = room.channels[1];
      const seen = () => room.roles.some(({ channels }) => channels.includes(name));
      const hadRoles = seen();
      room.roles = room.roles.map((role) => (add.includes(role.id) ? { ...role, channels: [name] } : remove.includes(role.id) ? { ...role, channels: [] } : role));
      const hidden = added !== undefined && !seen() && (wasHidden || (hadRoles && roles.length > 0));
      if (hidden !== wasHidden) room.channels[1] = { ...room.channels[1], hidden };
      const kept = room.roles.filter(({ channels }) => channels.includes(name)).map(({ id }) => id);
      return ['seers', {}, { channel: name, roles: kept, hidden }];
    }],
    [/^PATCH .*\/garden\/automod$/, (part) => [null, null, Object.assign(filter, part)]],
    [/^POST .*\/automod\/words$/, ({ word }) => [null, null, { word, normalized: word }]],
    [/^POST .*\/garden\/ban$/, () => [null, null, null]]
  ];
  const me = { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
  at.theirs = (path, body) => {
    const [what, news] = SAVES.find(([ask]) => ask.test(path))[1](body, path);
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
    '/api/groups/garden/automod': filter,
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
  at.filter = filter;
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
    [/^PUT channels\/(\w+)$/, (who, body) => Object.assign(room.channels.find(({ name }) => name === who), body)],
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
      const [older] = lists.timeouts.filter((one) => one.name === name);
      without(lists.timeouts, (one) => one.name === name);
      lists.timeouts.unshift({ name, avatar: null, until: now() + seconds, reason: '', by: 'ann', member: true, created_at: older?.created_at ?? now() });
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
  const refusal = (asks) => (/^POST (channels|roles)$/.test(asks) ? [409, { error: 'name taken' }] : [404, { error: 'they are not in the group' }]);
  at.respond = async (method, path, body, id) => {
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
    if (at.look && method === 'GET' && path === '/api/groups/garden') return at.look();
    const around = /^\/chat\/garden\/general\/around\/([\d-]+)$/.exec(path)?.[1];
    if (around) return lists.lines.some(({ id }) => id === around) ? [200, { lines: lists.lines }] : [404, { error: 'no such line' }];
    const asks = `${method} ${path.replace(/^\/api\/groups\/garden\/?/, '')}`;
    const does = at.loses && DOES.find(([ask]) => ask.test(asks));
    if (does) {
      at.asked.push(asks);
      at.ids.push(id);
      if (at.loses === 'broken') return [500, { error: 'server trouble' }];
      if (at.loses.startsWith('line')) {
        if (at.asked.length > 1) return id && id === at.pressed ? [200, /^POST channels$/.test(asks) ? room.channels.at(-1) : /^POST roles$/.test(asks) ? room.roles.at(-1) : null] : refusal(asks);
        if (at.loses === 'line') at.pressed = id;
        does[1](does[0].exec(asks)[1], body);
        return null;
      }
      if (at.loses === 'answer') does[1](does[0].exec(asks)[1], body);
      return new Promise(() => undefined);
    }
    const save = SAVES.find(([ask]) => ask.test(`${method} ${path}`));
    if (!save) return at.read(path);
    const { turn: _turn, ...saved } = body;
    at.sent.push(Object.values(saved)[0]);
    const hold = at.slowly ? new Promise((go) => setTimeout(go, at.sent.length === 1 ? at.slowly : 0)) : new Promise((go) => at.held.push(go));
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
    if (channel && channelAt(path, body.uid) < 0) return [404, { error: 'no such channel' }];
    const [what, news, done] = save[1](saved, path);
    at.before?.();
    if (what) at.news(what, news);
    if (at.newsFirst) await hold;
    return [200, done];
  };
  at.read = (path) => (path in answers ? [200, answers[path]] : [404, null]);
  at.store = (method, path, { turn: _turn, ...body }) => SAVES.find(([ask]) => ask.test(`${method} ${path}`))[1](body, path);
  return at;
}

async function openPanel({ page, press, phone }) {
  if (phone && !(await page.locator('#user-drawer-open[aria-expanded=true]').count())) await press('#user-drawer-open:visible');
  if (!phone) await page.mouse.move(30, 300);
}

async function pressLogOut(it) {
  await openPanel(it);
  await it.press('#logout');
}

async function becomes(it, name) {
  const { page, press, phone } = it;
  await pressLogOut(it);
  await page.locator('#login-link, #account-login').first().waitFor({ state: 'attached' });
  await openPanel(it);
  await press('#login-link:visible, #account-login:visible');
  await page.locator('#auth-name').fill(name);
  await page.locator('#auth-password').fill('a-password-1!');
  await press('#auth-submit');
  await page.locator('#auth-dialog').waitFor({ state: 'detached' });
  if (!phone) return page.mouse.move(900, 6);
  if (await page.locator('#user-drawer-open[aria-expanded=true]').count()) await page.keyboard.press('Escape');
  await page.waitForTimeout(600);
}

module.exports = { becomes, ENDS, OUTSIDE, pressLogOut, site };
