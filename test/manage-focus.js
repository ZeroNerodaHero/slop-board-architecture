const playwright = require('./browser');
const { pressSave } = require('./save-key');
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
const SURE = '#role-delete-confirm';
const HELPER = { owner: false, perms: { ...PERMS, kick: false } };
const ROLES = [role('r1', 'helpers', 1), role('r2', 'cooks', 2), role('r3', 'guests', 3)];

function site(at) {
  const answer = (p) => {
    const group = {
      name: 'garden', slug: 'garden', title: 'garden', tag: 100, badge: 'grdn', color: '#3fb950', text_color: null, about: 'a place to talk', icon: null, banner: null, members: 1, mine: true, made_by: 'ann', created_at: 1, score: 1, muted: [], public: true, channels: at.channels
    };
    if (p === '/api/me') return { id: '00000000-0000-0000-0000-00000000000' + (at.me === 'ann' ? 1 : 2), name: at.me, renamed_at: null, has_password: true, held: [], oauth_verified: true };
    if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
    if (p === '/api/groups') return [group];
    if (p === '/api/explore') return { yours: [group], discover: [] };
    if (p === '/api/groups/garden') return { ...group, owner: at.owner, owner_role: at.ownerRole, perms: at.perms, roles: at.roles, favorite: false, tab_title: null, pins: {}, voice: {}, roster: at.owner ? MEMBERS : [{ ...MEMBERS[0], owner: false }, { ...MEMBERS[0], name: 'pal1' }], roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };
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
    if (method === 'POST' && p === '/api/groups/garden/channels') {
      at.sent.push(`POST channels ${sent.kind ?? 'text'}`);
      const made = channel(sent.name, `n${at.channels.length}`, { kind: sent.kind ?? 'text' });
      at.channels = [...at.channels, made];
      at.tell('channel', { channel: made });
      return [201, made];
    }
    if (method === 'PUT' && p === '/api/groups/garden/owner-role') {
      at.sent.push('PUT owner-role');
      return [200, { name: (at.ownerRole = sent.name) }];
    }
    const [, saved, part] = p.match(/^\/api\/groups\/garden\/channels\/([\w-]+)\/(cooldown|roles)$/) ?? [];
    if (part && method === 'PUT') {
      at.sent.push(`PUT channels/${saved}/${part}`);
      await wait(at.wait);
      if (part === 'cooldown') {
        at.channels = at.channels.map((one) => (one.name === saved ? { ...one, cooldown: sent.seconds } : one));
        return [200, { cooldown: sent.seconds }];
      }
      const ids = sent.add ?? sent.roles;
      at.roles = at.roles.map((one) => ({ ...one, channels: [...one.channels.filter((name) => name !== saved), ...(ids.includes(one.id) ? [saved] : [])] }));
      return [200, { channel: saved, roles: ids, hidden: false }];
    }
    const [, kind, key] = p.match(/^\/api\/groups\/garden\/(channels|roles)\/([\w-]+)$/) ?? [];
    if (kind && method !== 'GET') {
      at.sent.push(`${method} ${kind}/${key}`);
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
    me: 'ann',
    owner: true,
    ownerRole: 'owner',
    perms: PERMS,
    sent: [],
    wait: 0,
    gap: 0,
    tells: true,
    writes: (name) => name,
    tell,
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
      const { id, name, color, perms, cooldown } = next;
      tell('role', { role: { id, name, color, perms, cooldown }, channels_changed: false });
      return next;
    },
    dropRole(id) {
      at.roles = at.roles.filter((one) => one.id !== id);
      tell('unrole', { id, channels_changed: false });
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
      if (type === 'sub') socket.send(JSON.stringify({ type: 'subbed', rev, topics, refused: [], evicted: [] }));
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
    asks: async (id, name) => {
      await tab('roles');
      if (phone) await wait(NEXT_TAP_MS);
      await press(`#role-row-${id}`);
      await press('#role-delete');
      await page.locator(`${SURE}[open]`).waitFor();
      same([await page.locator(`${SURE} h2`).innerText(), at.sent], [`delete role ${name}?`, []], 'the question, and what was sent');
    },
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

const texts = (many) => [CHANNELS[0], ...Array.from({ length: many - 1 }, (_, i) => channel(`extra-${i}`, `x${i}`)), channel('voice', 'v1', { kind: 'voice' })];
const crew = (many) => Array.from({ length: many }, (_, i) => role(`r${i + 1}`, `crew-${i + 1}`, i + 1));
const strong = (many, which) => crew(many).map((one, i) => (which.includes(i) ? { ...one, perms: { ...NO_PERMS, kick: true } } : one));
const FULL = [CHANNELS[0], ...Array.from({ length: 19 }, (_, i) => channel(`extra-${i}`, `x${i}`)), channel('voice', 'v1', { kind: 'voice' })];
const picksCooldown = async (it) => {
  const on = await it.page.locator('#channel-form [aria-pressed=true][id^=channel-cooldown]').getAttribute('id');
  await it.press(on === 'channel-cooldown-30' ? '#channel-cooldown-60' : '#channel-cooldown-30');
};
const picksRole = async (it) => {
  const on = await it.page.locator('#channel-role-r1').getAttribute('aria-pressed');
  await it.press(on === 'true' ? '#channel-seers-everyone' : '#channel-role-r1');
};
const types = (box) => async (it) => {
  const now = await it.page.inputValue(box);
  await it.page.locator(box).fill(now.endsWith('x') ? now.slice(0, -1) : `${now}x`);
};
const FORMS = {
  channel: { tab: 'channels', form: '#channel-form', row: (name) => `channel-open-${name}`, button: 'channel' },
  role: { tab: 'roles', form: '#role-form', row: (id) => `role-row-${id}`, button: 'role' },
  'owner role': { tab: 'roles', form: '#owner-role-form', row: () => 'role-row-owner', button: 'owner-role' }
};
const DOUBLES = [
  ['7 text channels, the first one open, a cooldown picked', { channels: texts(7) }, 'channel', 'general', picksCooldown, 'save', 'PUT channels/general/cooldown', 'manage-channel-add', 'channel-open-extra-5'],
  ['5 text channels, the third one open, a role picked', { channels: texts(5) }, 'channel', 'extra-1', picksRole, 'save', 'PUT channels/extra-1/roles', 'manage-voice-add', 'manage-voice-add'],
  ['4 text channels, the first one open, a cooldown picked', { channels: texts(4) }, 'channel', 'general', picksCooldown, 'save', 'PUT channels/general/cooldown', 'channel-open-voice', 'channel-open-voice'],
  ['20 text channels, the last one open, a cooldown picked', { channels: FULL }, 'channel', 'extra-18', picksCooldown, 'save', 'PUT channels/extra-18/cooldown', 'channel-open-extra-18', 'channel-open-extra-18'],
  ['7 text channels, the first one open', { channels: texts(7) }, 'channel', 'general', null, 'cancel', null, 'manage-channel-add', 'channel-open-extra-5'],
  ['5 text channels, the third one open', { channels: texts(5) }, 'channel', 'extra-1', null, 'cancel', null, 'manage-voice-add', 'manage-voice-add'],
  ['a name typed', { roles: crew(12) }, 'role', 'r2', types('#role-name'), 'save', 'PATCH roles/r2', 'role-row-r', 'role-row-r'],
  ['nothing changed', { roles: crew(12) }, 'role', 'r2', null, 'cancel', null, 'role-row-r', 'role-row-r'],
  ['above a role she can not open', { ...HELPER, roles: strong(12, [5, 6, 7, 8, 9, 10, 11]) }, 'role', 'r2', null, 'cancel', null, 'role-row-r', 'role-row-r'],
  ['a name typed', { roles: crew(12) }, 'owner role', 'owner', types('#owner-role-name'), 'save', 'PUT owner-role', 'role-row-r', 'role-row-r'],
  ['nothing changed', { roles: crew(12) }, 'owner role', 'owner', null, 'cancel', null, 'role-row-r', 'role-row-r']
];
const ONE_TAP_MS = 480;
const pressTwice = async (it, [, , kind, name, changes, which, , wide, narrow], gap, presses) => {
  const { tab, form, row, button } = FORMS[kind];
  const nextTap = () => it.phone && wait(NEXT_TAP_MS);
  const under = it.phone ? narrow : wide;
  for (let tries = 1; ; tries += 1) {
    await it.tab(tab);
    await nextTap();
    await it.page.locator(`#${row(name)}`).scrollIntoViewIfNeeded();
    const behind = await it.page.evaluate((id) => [...document.querySelectorAll(`button[id^="${id}"]`)].map((one) => one.getBoundingClientRect()).map(({ top, bottom }) => [top, bottom]), under);
    await it.press(`#${row(name)}`);
    await it.page.locator(form).waitFor();
    await nextTap();
    await changes?.(it);
    await nextTap();
    await it.page.locator(`#${button}-${which}`).scrollIntoViewIfNeeded();
    const { x, y, width, height } = await it.page.locator(`#${button}-${which}`).boundingBox();
    const [from, to] = behind.map(([top, bottom]) => [Math.max(top, y), Math.min(bottom, y + height)]).sort((a, b) => b[1] - b[0] - a[1] + a[0])[0];
    const spot = [x + width / 2, from < to ? (from + to) / 2 : y + height / 2];
    const push = async (clickCount) => {
      if (it.phone) return it.page.touchscreen.tap(...spot);
      await it.page.mouse.move(...spot);
      await it.page.mouse.down({ clickCount });
      await it.page.mouse.up({ clickCount });
    };
    it.at.sent = [];
    await push(1);
    const first = Date.now();
    await it.gone(form);
    const hit = await it.page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('button')?.id, spot);
    if (!hit?.startsWith(under)) throw new Error(`${hit} lies under the second press, not ${under}`);
    await wait(Math.max(0, gap - (Date.now() - first)));
    for (let n = 2; n <= presses; n += 1) await push(n);
    if (!it.phone || Date.now() - first < ONE_TAP_MS) return;
    if (tries === 6) throw new Error('the second tap came too late six times');
    await wait(NEXT_TAP_MS);
    if (await it.page.locator('#channel-cancel, #role-cancel, #owner-role-cancel').count()) await it.press('#channel-cancel, #role-cancel, #owner-role-cancel');
  }
};

const CASES = {
  ...Object.fromEntries(
    DOUBLES.map((one) => {
      const [what, how, kind, name, , which, sends] = one;
      return [
        `a double press on ${which} of the ${kind} form, ${what}: the second one does nothing and the focus stays on the row`,
        [
          how,
          async (it) => {
            for (const [gap, presses] of [[120, 2], [250, 2], [400, 2], [120, 3]]) {
              await pressTwice(it, one, gap, presses);
              await wait(500);
              const left = await it.page.evaluate(() => [document.querySelectorAll('#channel-form, #role-form, #owner-role-form').length, [...document.querySelectorAll('[role=tooltip]')].filter((tip) => tip.checkVisibility()).map((tip) => tip.textContent)]);
              if (!it.phone) left[1] = [];
              same([it.at.sent, left, await it.focus()], [sends ? [sends] : [], [0, []], FORMS[kind].row(name)], `what was sent, forms and reasons open and the focus, ${gap} ms, ${presses} presses`);
            }
          }
        ]
      ];
    })
  ),
  'a single press on an add button or a row right after a save counts': [
    { channels: texts(5) },
    async (it) => {
      for (const [id, sent] of [['manage-channel-add', ['POST channels text']], ['manage-voice-add', ['POST channels voice']], ['channel-open-extra-3', []]]) {
        await it.openChannel('general');
        if (it.phone) await wait(NEXT_TAP_MS);
        await it.press('#channel-save');
        await it.gone('#channel-form');
        it.at.sent = [];
        if (it.phone) await wait(NEXT_TAP_MS);
        await it.press(`#${id}`);
        await it.seen('#channel-form');
        same(it.at.sent, sent, `what was sent by ${id}`);
        await it.press('#channel-cancel');
        await it.gone('#channel-form');
      }
    }
  ],
  'a save pressed as the second click of a double click is sent once': [
    { channels: texts(5) },
    async (it) => {
      await it.openChannel('general');
      await it.press('#channel-cooldown-30');
      if (it.phone) await wait(NEXT_TAP_MS);
      it.at.sent = [];
      if (it.phone) await it.press('#channel-save');
      else {
        const { x, y, width, height } = await it.page.locator('#channel-save').boundingBox();
        await it.page.mouse.move(x + width / 2, y + height / 2);
        await it.page.mouse.down({ clickCount: 2 });
        await it.page.mouse.up({ clickCount: 2 });
      }
      await it.gone('#channel-form');
      same(it.at.sent, ['PUT channels/general/cooldown'], 'what was sent');
    }
  ],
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
      const form = () => it.page.evaluate(() => [document.querySelector('#channel-form [role=heading]')?.textContent, document.querySelector('#channel-name')?.value]);
      const shows = async (want, what) => {
        for (const end = Date.now() + 4000; JSON.stringify(await form()) !== JSON.stringify(want) && Date.now() < end; ) await wait(30);
        await wait(150);
        same(await form(), want, what);
      };
      await it.openChannel('music');
      await it.press('#channel-name');
      it.at.rename('music', 'songs');
      await shows(['#songs', 'music'], 'the heading and the box with the cursor in it');
      await it.rests('channel-name', 'after another name, the cursor in the box');
      await it.press('#channel-form [role=heading]');
      await shows(['#songs', 'songs'], 'the heading and the box once it was left');
      await it.press('#channel-cancel');
      await it.gone('#channel-form');
      await it.rests('channel-open-songs', 'after cancel');
      await it.openChannel('songs');
      it.at.rename('songs', 'tunes');
      await it.gone('#channel-form');
      await it.rests('channel-open-tunes', 'after another name, the cursor in no field');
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
      await it.press('#role-delete-confirm-yes');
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
      await it.enter('#role-delete-confirm-yes');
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
      await pressSave(it.page);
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
      await it.press('#role-delete-confirm-yes');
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
  ],
  'a role is asked about first: no, escape, a press beside and back send nothing and leave the form as it was': [
    {},
    async (it) => {
      await it.openRole('r2');
      await it.write('#role-name', ' two');
      const ways = {
        no: () => it.press(`${SURE}-no`),
        escape: () => it.page.keyboard.press('Escape'),
        'a press beside': () => (it.phone ? it.page.touchscreen.tap(195, 40) : it.page.mouse.click(300, 400)),
        ...(it.phone && { back: () => it.page.goBack() })
      };
      for (const [way, close] of Object.entries(ways)) {
        await wait(NEXT_TAP_MS);
        await it.press('#role-delete');
        await it.seen(`${SURE}[open]`);
        same(await it.page.locator(`${SURE} h2`).innerText(), 'delete role cooks?', 'the question');
        await wait(NEXT_TAP_MS);
        await close();
        await it.gone(SURE);
        await it.rests('role-delete', `after ${way}`);
        same([await it.page.inputValue('#role-name'), it.at.sent], ['cooks two', []], `the name and what was sent after ${way}`);
      }
    }
  ],
  'yes pressed twice, by hand and by key, deletes one role once': [
    { wait: 300 },
    async (it) => {
      const yes = it.page.locator(`${SURE}-yes`);
      const twice = {
        hand: async () => {
          const { x, y, width, height } = await yes.boundingBox();
          const spot = [x + width / 2, y + height / 2];
          if (!it.phone) return it.page.mouse.dblclick(...spot);
          await it.page.touchscreen.tap(...spot);
          await it.page.touchscreen.tap(...spot);
        },
        key: async () => {
          await yes.focus();
          await it.page.keyboard.press('Enter');
          await it.page.keyboard.press('Enter');
        }
      };
      for (const [how, id, name, next] of [['hand', 'r2', 'cooks', 'r3'], ['key', 'r1', 'helpers', 'r3']]) {
        await it.asks(id, name);
        if (it.phone) await wait(NEXT_TAP_MS);
        await twice[how]();
        await it.gone('#role-form');
        await it.rests(`role-row-${next}`, `after a double press by ${how}`);
        same([it.at.sent, await it.page.locator(SURE).count()], [[`DELETE roles/${id}`], 0], `what was sent by ${how}, and questions left`);
        it.at.sent = [];
      }
    }
  ],
  'somebody else deletes the role that is asked about: the question goes and the next row has the focus': [
    {},
    async (it) => {
      await it.asks('r2', 'cooks');
      it.at.dropRole('r2');
      await it.gone(SURE);
      await it.gone('#role-form');
      await it.rests('role-row-r3', 'after somebody deleted it');
      same(it.at.sent, [], 'what was sent');
    }
  ],
  'somebody else renames the role that is asked about: the question says the new name and yes deletes it': [
    {},
    async (it) => {
      await it.asks('r2', 'cooks');
      it.at.changeRole({ ...it.at.roles[1], name: 'chefs' });
      await it.page.locator(`${SURE} h2`, { hasText: 'delete role chefs?' }).waitFor();
      if (it.phone) await wait(NEXT_TAP_MS);
      await it.press(`${SURE}-yes`);
      await it.gone('#role-form');
      same(it.at.sent, ['DELETE roles/r2'], 'what was sent');
    }
  ],
  'the role that is asked about gets a power you do not hold: the question goes, and does not come back without it': [
    HELPER,
    async (it) => {
      await it.asks('r2', 'cooks');
      const [, was] = it.at.roles;
      it.at.changeRole({ ...was, perms: { ...was.perms, kick: true } });
      await it.gone(SURE);
      await it.seen('#role-delete[aria-disabled=true]');
      await it.rests('role-delete', 'after the question went');
      it.at.changeRole(was);
      await it.seen('#role-delete:not([aria-disabled])');
      await wait(200);
      same([await it.page.locator(SURE).count(), it.at.sent], [0, []], 'questions, and what was sent');
    }
  ],
  'another account comes while a role is asked about: the question goes and nothing is sent': [
    {},
    async (it) => {
      await it.asks('r2', 'cooks');
      it.at.me = 'pal1';
      await it.page.evaluate(() => {
        localStorage.setItem('login-mark', `${Date.now()}.other 0`);
        window.dispatchEvent(new StorageEvent('storage', { key: 'login-mark' }));
      });
      await it.gone(SURE);
      await wait(300);
      same([await it.page.locator(SURE).count(), it.at.sent], [0, []], 'questions, and what was sent');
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
