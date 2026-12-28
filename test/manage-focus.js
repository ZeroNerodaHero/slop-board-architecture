const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 4);
const NEXT_TAP_MS = 550;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const same = (now, want, what) => {
  if (JSON.stringify(now) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(now)}, not ${JSON.stringify(want)}`);
};
const PERMS = { appearance: true, roles: true, channels: true, kick: true, ban: true, emotes: true, filter: true };
const NO_PERMS = Object.fromEntries(Object.keys(PERMS).map((power) => [power, false]));
const MEMBERS = [{ name: 'ann', owner: true, avatar: null, joined: 1700000000000, roles: [], timeout: null }];
const channel = (name, uid, more = {}) => ({ name, uid, about: '', can_delete: true, can_edit: true, cooldown: 0, hidden: false, ...more });
const role = (id, name, position) => ({ id, name, color: '#f85149', perms: NO_PERMS, channels: [], cooldown: 0, position });
const CHANNELS = [
  channel('general', 'u1', { home: true, can_delete: false }),
  channel('music', 'u2'),
  channel('films', 'u3'),
  channel('games', 'u4'),
  channel('lounge', 'v1', { kind: 'voice' }),
  channel('stage', 'v2', { kind: 'voice' })
];
const MANY = [...CHANNELS.slice(0, 4), ...Array.from({ length: 14 }, (_, i) => channel(`extra-${i}`, `x${i}`)), ...CHANNELS.slice(4)];
const ROLES = [role('r1', 'helpers', 1), role('r2', 'cooks', 2), role('r3', 'guests', 3)];

function site(at) {
  const answer = (p) => {
    const group = {
      name: 'garden', slug: 'garden', title: 'garden', tag: 100, badge: 'grdn', color: '#3fb950', text_color: null, about: 'a place to talk', icon: null, banner: null, members: 1, mine: true, made_by: 'ann', created_at: 1, score: 1, muted: [], public: true, channels: at.channels
    };
    if (p === '/api/me') return { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
    if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
    if (p === '/api/groups') return [group];
    if (p === '/api/explore') return { yours: [group], discover: [] };
    if (p === '/api/groups/garden') return { ...group, owner: true, owner_role: 'owner', perms: PERMS, roles: at.roles, favorite: false, tab_title: null, pins: {}, voice: {}, roster: MEMBERS, roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };
    if (p === '/api/groups/garden/messages') return { general: [] };
    if (/^\/api\/groups\/garden\/(join-requests)$/.test(p)) return [];
    if (p.endsWith('/pins')) return { pins: [] };
    if (p === '/api/notifications') return { settings: {}, items: [] };
    if (p === '/api/anon-requests') return { requests: [] };
    if (p === '/api/news' || p === '/api/feed') return { posts: [] };
    if (p === '/api/boards') return { boards: [], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: 1 };
    if (p === '/api/following' || p === '/api/dms') return [];
    return null;
  };
  return async (method, p, sent) => {
    const [, kind, key] = p.match(/^\/api\/groups\/garden\/(channels|roles)\/([\w-]+)$/) ?? [];
    if (kind && method !== 'GET') {
      if (at.wait) await wait(at.wait);
      if (kind === 'roles' && method === 'PATCH') {
        const was = at.roles.find((one) => one.id === key);
        if (!was) return [404, { error: 'no such role' }];
        return [200, at.changeRole({ ...was, ...sent, perms: { ...was.perms, ...sent.perms } })];
      }
      if (kind === 'roles' && method === 'DELETE') return at.dropRole(key), [204, null];
      if (kind === 'roles') return [405, null];
      if (method === 'DELETE') return at.drop(key), [204, null];
      const name = at.writes(sent.name);
      if (at.tells) at.rename(key, name);
      else at.channels = at.channels.map((one) => (one.name === key ? { ...one, name } : one));
      await wait(at.gap);
      return [200, at.channels.find((one) => one.name === name)];
    }
    const body = answer(p);
    return [body ? 200 : 404, body];
  };
}

async function open(browser, phone, how) {
  const sockets = new Set();
  const tell = (what, more) => {
    for (const socket of sockets) socket.send(JSON.stringify({ type: 'group', group: 'garden', what, ...more }));
  };
  const at = {
    channels: CHANNELS,
    roles: ROLES,
    wait: 0,
    gap: 0,
    tells: true,
    writes: (name) => name,
    rename(from, name) {
      const { uid } = at.channels.find((one) => one.name === from);
      at.channels = at.channels.map((one) => (one.name === from ? { ...one, name } : one));
      tell('channel_renamed', { channel: from, name, uid });
    },
    drop(name) {
      const { uid } = at.channels.find((one) => one.name === name);
      at.channels = at.channels.filter((one) => one.name !== name);
      tell('unchannel', { channel: name, uid });
    },
    changeRole(next) {
      at.roles = at.roles.map((one) => (one.id === next.id ? next : one));
      tell('role', { role: next });
      return next;
    },
    dropRole(id) {
      at.roles = at.roles.filter((one) => one.id !== id);
      tell('unrole', { id });
    },
    ...how
  };
  const context = await browser.newContext({ ...(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 700 } }), serviceWorkers: 'block', reducedMotion: 'reduce', colorScheme: 'light' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    window.nowhere = 0;
    new MutationObserver(() => {
      const el = document.activeElement;
      if (document.getElementById('manage-channels') && !document.getElementById('channel-form') && (!el || el === document.body)) window.nowhere += 1;
    }).observe(document, { childList: true, subtree: true });
  });
  await context.routeWebSocket(/.*/, (socket) => {
    sockets.add(socket);
    socket.onMessage((raw) => {
      const { type, rev, topics = [] } = JSON.parse(raw);
      if (type === 'hello') socket.send(JSON.stringify({ type: 'ready', v: 1, beat: 20000 }));
      if (type === 'sub') socket.send(JSON.stringify({ type: 'subbed', rev, topics }));
    });
  });
  const respond = site(at);
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const [status, body] = await respond(route.request().method(), new URL(route.request().url()).pathname, route.request().postDataJSON?.());
    return route.fulfill({ status, contentType: 'application/json', body: status === 204 ? '' : JSON.stringify(body) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(`${BASE}/groups/garden?manage`);
  const press = (selector) => (phone ? page.locator(selector).tap() : page.locator(selector).click());
  const tab = async (name) => {
    if (phone && (await page.locator('#group-manage-back').count())) await press('#group-manage-back');
    await press(`#manage-tab-${name}`);
  };
  const focus = () => page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
  await page.locator('#manage-tab-bans').waitFor();
  return {
    at,
    page,
    phone,
    context,
    press,
    tab,
    focus,
    gone: (selector) => page.locator(selector).waitFor({ state: 'detached' }),
    seen: (selector) => page.locator(selector).waitFor(),
    rests: async (want, what) => {
      const end = Date.now() + 4000;
      while ((await focus()) !== want && Date.now() < end) await wait(30);
      await wait(150);
      same(await focus(), want, what);
    },
    openChannel: async (name) => {
      await tab('channels');
      if (phone) await wait(NEXT_TAP_MS);
      await press(`#channel-open-${name}`);
      await page.locator('#channel-form').waitFor();
    },
    openRole: async (id) => {
      await tab('roles');
      if (phone) await wait(NEXT_TAP_MS);
      await press(`#role-row-${id}`);
      await page.locator('#role-form').waitFor();
    },
    lit: () => page.evaluate(() => document.activeElement.matches(':focus-visible')),
    enter: async (selector) => {
      await page.locator(selector).focus();
      await page.keyboard.press('Enter');
    },
    write: async (box, words) => {
      await press(box);
      await page.keyboard.press('End');
      await page.keyboard.type(words);
    }
  };
}

const renamed = async (it, name = 'music', words = '-two') => {
  await it.openChannel(name);
  await it.write('#channel-name', words);
  await it.press('#channel-save');
  await it.gone('#channel-form');
};
const neverNowhere = async (it) => same(await it.page.evaluate(() => window.nowhere), 0, 'times the focus was nowhere with the form closed');

const CASES = {
  'a saved rename: the focus is on the row, and tab goes on from there': [
    {},
    async (it, engine) => {
      await renamed(it);
      await it.rests('channel-open-music-two', 'after a rename');
      await neverNowhere(it);
      if (engine !== 'chromium') return;
      await it.page.keyboard.press('Tab');
      same(await it.focus(), 'channel-drag-films', 'after tab');
    }
  ],
  'a saved rename whose answer comes after its news, or without any': [
    { gap: 400 },
    async (it) => {
      await renamed(it);
      same(await it.focus(), 'channel-open-music-two', 'before the answer');
      await wait(600);
      await it.rests('channel-open-music-two', 'after the answer');
      it.at.tells = false;
      await renamed(it, 'lounge', '-two');
      await it.rests('channel-open-lounge-two', 'without news');
      await neverNowhere(it);
    }
  ],
  'a rename the server writes in another way': [
    { writes: (name) => name.replace('-two', '2'), tells: false },
    async (it) => {
      await renamed(it);
      await it.rests('channel-open-music2', 'after a rename');
      await neverNowhere(it);
    }
  ],
  'somebody else renames and deletes the channel right after the save': [
    {},
    async (it) => {
      await renamed(it);
      it.at.rename('music-two', 'songs');
      await it.rests('channel-open-songs', 'after another name');
      it.at.drop('songs');
      await it.rests('channel-open-films', 'after it was deleted');
      it.at.drop('games');
      it.at.drop('films');
      await it.rests('channel-open-general', 'with nothing under it');
      await neverNowhere(it);
    }
  ],
  'somebody else renames or deletes the open channel': [
    {},
    async (it) => {
      await it.openChannel('music');
      await it.press('#channel-name');
      it.at.rename('music', 'songs');
      await it.gone('#channel-form');
      await it.rests('channel-open-songs', 'after another name');
      await it.openChannel('stage');
      await it.press('#channel-name');
      it.at.drop('stage');
      await it.gone('#channel-form');
      await it.rests('channel-open-lounge', 'after it was deleted');
      await neverNowhere(it);
    }
  ],
  'a deleted channel: the focus is on the next one': [
    { wait: 200 },
    async (it) => {
      await it.openChannel('music');
      await it.press('#channel-delete');
      await it.press('#manage-channel-delete-music-yes');
      await it.gone('[data-channel="music"]');
      await it.rests('channel-open-films', 'after it was deleted');
    }
  ],
  'after a touch or a mouse press the row with the focus is not lit': [
    { wait: 200 },
    async (it) => {
      await it.openChannel('music');
      await it.press('#channel-delete');
      await it.press('#manage-channel-delete-music-yes');
      await it.gone('[data-channel="music"]');
      await it.rests('channel-open-films', 'after a channel was deleted');
      same(await it.lit(), false, 'lit after a channel was deleted');
      it.at.drop('films');
      await it.rests('channel-open-games', 'after somebody deleted the next');
      same(await it.lit(), false, 'lit after somebody deleted the next');
      await renamed(it, 'games');
      await it.rests('channel-open-games-two', 'after a rename');
      same(await it.lit(), false, 'lit after a rename');
      await it.openRole('r2');
      await it.press('#role-delete');
      await it.gone('#role-form');
      await it.rests('role-row-r3', 'after a role was deleted');
      same(await it.lit(), false, 'lit after a role was deleted');
    }
  ],
  'after a key the row with the focus is lit': [
    { wait: 200 },
    async (it) => {
      await it.tab('channels');
      await it.enter('#channel-open-music');
      await it.seen('#channel-form');
      await it.enter('#channel-delete');
      await it.enter('#manage-channel-delete-music-yes');
      await it.gone('[data-channel="music"]');
      await it.rests('channel-open-films', 'after a channel was deleted');
      same(await it.lit(), true, 'lit after a channel was deleted');
      await it.tab('roles');
      await it.enter('#role-row-r2');
      await it.seen('#role-form');
      await it.enter('#role-delete');
      await it.gone('#role-form');
      await it.rests('role-row-r3', 'after a role was deleted');
      same(await it.lit(), true, 'lit after a role was deleted');
    }
  ],
  'cancel puts the focus on the row': [
    {},
    async (it) => {
      await it.openChannel('music');
      await it.press('#channel-cancel');
      await it.rests('channel-open-music', 'after cancel');
    }
  ],
  'a save by key keeps the form and the place in the name': [
    { gap: 150 },
    async (it) => {
      await it.openChannel('music');
      await it.write('#channel-name', '-two');
      await it.page.keyboard.press('ArrowLeft');
      const mac = await it.page.evaluate(() => /mac|iphone/i.test(navigator.userAgentData?.platform || `${navigator.platform} ${navigator.userAgent}`));
      await it.page.keyboard.press(mac ? 'Meta+s' : 'Control+s');
      await it.seen('[data-channel="music-two"][data-open]');
      await it.rests('channel-name', 'after the save');
      await it.page.keyboard.type('x');
      same(await it.page.inputValue('#channel-name'), 'music-twxo', 'the name');
    }
  ],
  'focus that went elsewhere during a save stays there': [
    { wait: 500 },
    async (it) => {
      const away = (id) => it.page.evaluate((id) => document.getElementById(id).focus(), id);
      await it.openChannel('music');
      await it.write('#channel-name', '-two');
      await it.press('#channel-save');
      await away('manage-voice-add');
      await it.gone('#channel-form');
      await it.rests('manage-voice-add', 'after a rename');
      await it.openRole('r1');
      await it.write('#role-name', ' two');
      await it.press('#role-save');
      await away('manage-tab-roles');
      await it.gone('#role-form');
      await it.rests('manage-tab-roles', 'after a role');
    }
  ],
  'nothing scrolls when the row with the focus is renamed or deleted out of sight': [
    { channels: MANY },
    async (it) => {
      await renamed(it, 'extra-12');
      await it.rests('channel-open-extra-12-two', 'after a rename');
      const top = () => it.page.evaluate(() => document.querySelector('[role="tabpanel"]').scrollTop);
      await it.page.evaluate(() => (document.querySelector('[role="tabpanel"]').scrollTop = 0));
      it.at.rename('extra-12-two', 'songs');
      await it.rests('channel-open-songs', 'after another name');
      same(await top(), 0, 'px scrolled');
      it.at.drop('songs');
      await it.rests('channel-open-extra-13', 'after it was deleted');
      same(await top(), 0, 'px scrolled');
    }
  ],
  'a role: renamed, deleted, and deleted by somebody else': [
    { wait: 100 },
    async (it) => {
      await it.openRole('r2');
      await it.write('#role-name', ' two');
      await it.press('#role-save');
      await it.gone('#role-form');
      await it.rests('role-row-r2', 'after a rename');
      await it.openRole('r2');
      await it.press('#role-delete');
      await it.gone('#role-form');
      await it.rests('role-row-r3', 'after it was deleted');
      it.at.dropRole('r3');
      await it.rests('role-row-r1', 'after somebody deleted the next');
      await it.openRole('r1');
      await it.press('#role-name');
      it.at.dropRole('r1');
      await it.gone('#role-form');
      await it.rests('role-row-owner', 'after somebody deleted the open one');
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
            await run(it, engine);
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
    await browser.close();
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
