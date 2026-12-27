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
  channels: [channelOf('general'), channelOf('old'), channelOf('side'), channelOf('talk', { kind: 'voice' }), channelOf('den', { kind: 'voice' })]
});
const lineOf = (channel, uid, i) => ({ id: `${NOW + i}-0`, from: 'bob', text: `[the people](${BASE}/people) ${uid} ${i}`, verified: true, oauth_verified: false, groups: [], avatar: null, at: NOW + i, images: [], channel, reactions: [] });
const dmOf = (id) => ({ id, from: id % 2 ? 'bob' : 'ann', to: id % 2 ? 'ann' : 'bob', text: `private ${id}`, at: NOW + id, images: [], reply: null });

const saidLine = (channel, uid, text, i) => ({ ...lineOf(channel, uid, 1001 + i), from: 'ann', text });

function answer(path, club, said = [], count = 2) {
  const texts = club.channels.filter((one) => one.kind !== 'voice');
  if (path === '/api/me') return { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
  if (path.includes('/rt/ticket')) return { ticket: 'a'.repeat(32), ttl: 30 };
  if (path === '/api/groups/club') return club;
  if (path === '/api/groups/band') return { ...roomOf(), name: 'band', slug: 'band', title: 'band', tag: 200 };
  if (path === '/api/groups/band/messages') return answer('/api/groups/club/messages', roomOf());
  if (path === '/api/groups/club/messages') return Object.fromEntries(texts.map(({ name, uid }) => [name, [...Array.from({ length: count }, (_, i) => lineOf(name, uid, i + 1)), ...said.flatMap(([to, text], i) => (to === uid ? [saidLine(name, uid, text, i)] : []))]]));
  if (path === '/api/groups' || path === '/api/following') return [];
  if (path === '/api/dms') return [{ id: 'd-bob', name: 'bob', verified: true, avatar: null, bio: '', presence: 'online', last: dmOf(3), unread: 0 }];
  if (path === '/api/dm/bob') return { name: 'bob', friends: true, lines: [1, 2, 3].map(dmOf) };
  if (path === '/api/dm/bob/call') return { id: 'c1', peer: 'bob', server: `dm--${'0a'.repeat(14)}`, channel: 'call', state: 'ringing' };
  if (path === '/api/users/bob') return { name: 'bob', bio: 'hello', verified: true, oauth_verified: false, avatar: null, presence: 'online', following: false };
  if (path === '/api/notifications') return { settings: { follow: true, dm: true, chat: true, mention: true }, items: [] };
  if (path === '/api/notifications') return { settings: { follow: true, dm: true, chat: true, mention: true }, items: [] };
  if (path === '/api/news') return { posts: [] };
  if (path === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (path === '/api/boards') return { boards: [], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: NOW };
  return null;
}

async function open(browser, { wide = true, from = OLD, count, club }) {
  const context = await browser.newContext({ viewport: wide ? { width: 1280, height: 800 } : { width: 390, height: 844 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  const net = { waiting: [], sockets: [], asked: [], club: { ...roomOf(), ...club }, said: [] };
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  await context.routeWebSocket(/.*/, (ws) => {
    if (net.shut) return ws.close();
    net.sockets.push(ws);
    ws.onMessage((raw) => {
      const frame = JSON.parse(String(raw));
      if (frame.type === 'hello') ws.send(JSON.stringify({ type: 'ready', v: 1, beat: 25000 }));
      if (frame.type === 'sub') ws.send(JSON.stringify({ type: 'subbed', rev: frame.rev, topics: frame.topics, refused: [], evicted: [] }));
      if (frame.type !== 'say') return;
      const there = net.club.channels.find((one) => one.name === frame.topic.split('/')[1]);
      if (!there || (frame.uid && frame.uid !== there.uid)) return ws.send(JSON.stringify({ type: 'nack', rid: frame.rid, error: 'that channel has changed', code: 'channel_changed' }));
      const line = saidLine(there.name, there.uid, frame.text, net.said.length);
      net.said.push([there.uid, frame.text]);
      ws.send(JSON.stringify({ type: 'ack', rid: frame.rid, id: line.id }));
      ws.send(JSON.stringify({ type: 'message', topic: `chat:club/${there.name}`, ...line }));
    });
  });
  await context.route((url) => url.host !== new URL(BASE).host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt|events)\//, async (route) => {
    const path = new URL(route.request().url()).pathname;
    net.asked.push(path);
    if (path.endsWith('/join')) return;
    if (net.unread && path === '/api/groups/club') await new Promise((go) => net.unread.push(go));
    const body = answer(path, net.club, net.said, count);
    return route.fulfill({ status: body ? 200 : 404, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
  });
  await context.route((url) => CODE.test(url.pathname), async (route) => {
    if (net.waiting) await new Promise((go) => net.waiting.push(go));
    return route.continue().catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const at = { context, page, net, wide };
  const titled = (slug) => {
    net.club = { ...net.club, slug, title: slug };
    return { what: 'title', title: slug, renamed_at: NOW / 1000, slug };
  };
  at.hear = async (change) => {
    net.sockets.at(-1).send(JSON.stringify({ type: 'group', group: 'club', ...change }));
    await wait(400);
  };
  at.rename = (channel, name) => {
    net.club = { ...net.club, channels: net.club.channels.map((one) => (one.name === channel ? { ...one, name } : one)) };
    return at.hear({ what: 'channel_renamed', channel, name });
  };
  at.renames = async (...pairs) => {
    const frames = pairs.map(([channel, name]) => {
      if (channel === 'club') return JSON.stringify({ type: 'group', group: 'club', ...titled(name) });
      const { uid } = net.club.channels.find((one) => one.name === channel);
      net.club = { ...net.club, channels: net.club.channels.map((one) => (one.name === channel ? { ...one, name } : one)) };
      return JSON.stringify({ type: 'group', group: 'club', what: 'channel_renamed', channel, name, uid });
    });
    for (const frame of frames) net.sockets.at(-1).send(frame);
    await wait(600);
  };
  at.missed = async (...pairs) => {
    const links = net.sockets.length;
    net.shut = true;
    await net.sockets.at(-1).close();
    const heard = pairs.map(([channel, name]) => {
      if (channel === 'club') return { type: 'group', group: 'club', ...titled(name) };
      const { uid } = net.club.channels.find((one) => one.name === channel);
      net.club = { ...net.club, channels: net.club.channels.map((one) => (one.name === channel ? { ...one, name } : one)) };
      return { type: 'group', group: 'club', what: 'channel_renamed', channel, name, uid };
    });
    await wait(200);
    net.shut = false;
    for (const end = Date.now() + 15000; net.sockets.length === links; await wait(50)) if (Date.now() > end) throw new Error('the page did not connect again');
    await wait(1500);
    return heard;
  };
  at.renameGroup = (slug) => at.hear(titled(slug));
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
  if (!club?.slug) same(await at.path(), from, 'the address at the start');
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
const inTurn = (...pairs) => async (at) => {
  for (const pair of pairs) await at.renames(pair);
};
const atOnce = (...pairs) => (at) => at.renames(...pairs);
const TWO = [['old', 'fresh'], ['general', 'lobby']];
const SWAP = [['old', 'tmp'], ['general', 'old'], ['tmp', 'general2']];
const CALLS = [['talk', 'tmp'], ['den', 'talk'], ['tmp', 'den2']];
const away = (...pairs) => (at) => at.missed(...pairs);
const awayThenHeard = (...pairs) => async (at) => {
  for (const frame of await at.missed(...pairs)) at.net.sockets.at(-1).send(JSON.stringify(frame));
  await wait(800);
};
const TAKEN = [['old', 'fresh'], ['side', 'old']];
const CREW = ['club', 'crew'];
const DEN = '/groups/club/old?voice=talk';
const inVoice = (want, heard, leaves) => async (at) => {
  if (leaves) await at.leave();
  const entries = await at.entries();
  await heard(at);
  if (leaves) {
    same(await at.path(), '/', 'while the next page loads');
    await at.back();
  }
  same([await at.path(), (await at.entries())[1], await at.page.locator('#voice-room').getAttribute('aria-label')], [want, leaves ? 0 : entries[1], `voice: ${want.split('voice=')[1]}`], 'the open voice channel');
};
const saysOnly = (channel) => async (at) => {
  const lines = await at.page.locator('#chat-lines [data-id]').allInnerTexts();
  same(lines.length > 0 && lines.every((line) => line.includes(`uid-${channel} `)), true, `only lines of ${channel}`);
};
const place = (at) =>
  at.page.evaluate(() => {
    const box = document.querySelector('#chat-lines');
    const list = [box, ...box.querySelectorAll('*')].find((one) => one.scrollHeight > one.clientHeight + 5 && /auto|scroll/.test(getComputedStyle(one).overflowY));
    const { top } = list.getBoundingClientRect();
    const first = [...box.querySelectorAll('[data-id]')].find((one) => one.getBoundingClientRect().bottom > top + 1);
    return { line: first.dataset.id, y: Math.round(first.getBoundingClientRect().top - top), away: list.scrollHeight - list.clientHeight - list.scrollTop > 200 };
  });
const watch = (at) =>
  at.page.evaluate(() => {
    window.fewest = Infinity;
    const look = () => {
      window.fewest = Math.min(window.fewest, document.querySelectorAll('#chat-lines [data-id]').length);
      requestAnimationFrame(look);
    };
    look();
  });
const keeps = (want, heard, opens) => async (at) => {
  const { page, net } = at;
  const box = page.locator('#chat-text');
  await box.click();
  await page.keyboard.type('half a');
  await page.locator('#chat-lines').hover();
  for (let i = 0; i < 6; i += 1) {
    await page.mouse.wheel(0, -300);
    await wait(80);
  }
  await wait(900);
  if (opens) await opens(at);
  const was = await place(at);
  same(was.away, true, 'reading back at the start');
  const window = await page.evaluate(() => {
    window.held = [document.querySelector('#chat-lines'), document.activeElement, document.querySelector('#group-manage, #group-pins')];
    return Boolean(window.held[2]);
  });
  same(window, Boolean(opens), 'the open window at the start');
  await watch(at);
  const asked = net.asked.length;
  const sockets = net.sockets.length;
  await heard(at);
  await wait(600);
  same(await at.path(), want, 'the new address');
  same(await place(at), was, 'the place in the chat');
  same(await page.evaluate(() => [window.fewest > 0, window.held[0].isConnected, document.activeElement === window.held[1], !window.held[2] || window.held[2].isConnected]), [true, true, true, true], 'the lines, the chat, the cursor and the window');
  const gap = want.endsWith('/old') ? null : '/api/groups/club/messages';
  same([net.asked.slice(asked).filter((path) => path !== gap), net.sockets.length], [[], sockets], 'what was asked again');
  if (opens) return;
  await page.keyboard.type(' word');
  same((await box.innerText()).trim(), 'half a word', 'the typed words');
};
const both = (...runs) => async (at) => {
  for (const run of runs) await run(at);
};
const press = async (at, link) => {
  await at.page.locator(link).first().evaluate((a) => a.click());
  await wait(600);
};
const toAccount = async (at) => {
  await at.page.locator('#user-drawer-open').first().click();
  await wait(600);
};
const toChat = async (at) => {
  await toAccount(at);
  await at.page.locator('#dms-open').click();
  await at.page.locator('#friend-chat').getByText('bob').first().click();
  await at.page.locator('#friend-chat-text').click();
  await wait(600);
};
const showCall = async (at) => {
  await at.page.locator('#voice-bar-grab').click();
  await wait(600);
};
const WINDOWS = {
  'the bell panel': { wide: true, more: true, box: '#notifications-panel', open: (at) => at.page.locator('#notifications').first().click() },
  'the bell panel on a phone': {
    box: '#notifications-panel',
    under: '#user-drawer',
    open: async (at) => {
      await toAccount(at);
      await at.page.locator('#drawer-notifications').click();
    }
  },
  'the account page on a phone': { box: '#user-drawer', open: toAccount },
  'a private chat on a phone': {
    more: true,
    box: '#friend-chat-text',
    under: '#friend-chat',
    open: async (at) => {
      await toChat(at);
      await at.page.keyboard.type('half a');
    },
    after: async (at) => {
      await at.page.keyboard.type(' word');
      same((await at.page.locator('#friend-chat-text').innerText()).trim(), 'half a word', 'the typed words');
    }
  },
  'the profile window': { wide: true, box: '#profile-popup', open: (at) => press(at, '#chat-lines [data-from="bob"]') },
  'the profile window on a phone': { box: '#profile-popup', open: (at) => press(at, '#chat-lines [data-from="bob"]') },
  'the call on a phone': {
    from: DEN,
    box: '#voice-sheet',
    beside: '#voice-bar',
    open: async (at) => {
      await at.page.locator('#voice-room-join').click();
      await press(at, '#group-channel-old');
      await showCall(at);
    }
  },
  'a private call on a phone': {
    box: '#voice-sheet',
    beside: '#voice-bar',
    open: async (at) => {
      await toChat(at);
      await at.page.locator('#friend-chat-call').click();
      await wait(300);
      while (await shows(at, '#user-drawer')) await at.back();
      await showCall(at);
    }
  }
};
const shows = (at, box) =>
  at.page.evaluate((one) => {
    const el = document.querySelector(one);
    const { top, bottom, left, right } = el?.getBoundingClientRect() ?? { bottom: 0 };
    return bottom - top > 0 && bottom > 0 && right > 0 && left < innerWidth && top < innerHeight;
  }, box);
const opens = async (at, { box, open }) => {
  await open(at);
  await wait(600);
  same(await shows(at, box), true, 'the window at the start');
};
const windowStays = (one, want, heard) => async (at) => {
  const { page } = at;
  await opens(at, one);
  const entries = await at.entries();
  await page.evaluate((parts) => {
    window.held = [document.activeElement, ...parts.filter(Boolean).map((part) => document.querySelector(part))];
  }, [one.box, one.beside]);
  await heard(at);
  await wait(600);
  same([await at.path(), await at.entries()], [want, entries], 'the new address');
  same([await shows(at, one.box), await page.evaluate(() => [window.held[0] === document.activeElement, window.held.every((el) => el.isConnected)])], [true, [true, true]], 'the window, the cursor');
  if (one.after) await one.after(at);
  if (at.wide) return;
  await at.back();
  same([await at.path(), await shows(at, one.box), one.under ? await shows(at, one.under) : true], [want, false, true], 'one back');
};
const windowLeaves = (one, heard, link, want) => async (at) => {
  await opens(at, one);
  await heard(at);
  await press(at, link);
  await wait(600);
  same([await at.path(), await shows(at, one.box)], [want, false], 'after the press');
};
const openWindows = Object.fromEntries(
  Object.entries(WINDOWS).flatMap(([name, one]) => {
    const { wide = false, from } = one;
    const given = (run) => ({ wide, from, run });
    const all = [
      [`a group rename while ${name} is open`, given(windowStays(one, '/groups/crew/old', group))],
      [`a channel rename while ${name} is open`, given(windowStays(one, FRESH, once))],
      [`the channel that took the old name pressed while ${name} is open`, given(windowLeaves(one, inTurn(...TAKEN), '#group-channel-old', OLD))]
    ];
    if (!one.more) return all;
    return [
      ...all,
      [`a group and a channel renamed at once while ${name} is open`, given(windowStays(one, '/groups/crew/fresh', atOnce(['old', 'fresh'], CREW)))],
      [`renames missed while ${name} is open`, given(windowStays(one, '/groups/crew/fresh', away(CREW, ...TAKEN)))],
      [`another channel pressed while ${name} is open`, given(windowLeaves(one, () => wait(0), '#group-channel-side', '/groups/club/side'))],
      [`another channel pressed right after a rename while ${name} is open`, given(windowLeaves(one, once, '#group-channel-side', '/groups/club/side'))]
    ];
  })
);

const CASES = {
  ...openWindows,
  'back pressed right after a rename while the bell panel is open': {
    from: '/groups/club/side',
    run: async (at) => {
      await press(at, '#group-channel-old');
      await opens(at, WINDOWS['the bell panel']);
      await once(at);
      same([await at.path(), await shows(at, '#notifications-panel')], [FRESH, true], 'after the rename');
      await at.back();
      same([await at.path(), await shows(at, '#notifications-panel')], ['/groups/club/side', false], 'one back');
    }
  },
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
  'the old address of a renamed group': {
    club: { slug: 'crew', title: 'crew' },
    run: async (at) => {
      same([await at.path(), await at.entries(), (await at.lines()) > 0], ['/groups/crew/old', [2, 0], true], 'the new address');
    }
  },
  'back in the renamed group, the lines never go': {
    run: async (at) => {
      await at.leave();
      await group(at);
      await watch(at);
      await at.back();
      same([await at.path(), await at.page.evaluate(() => window.fewest)], ['/groups/crew/old', 2], 'the fewest lines on screen');
    }
  },
  'a rename while you stay': { run: stays(FRESH, once) },
  'a rename while you stay on a phone': { wide: false, run: stays(FRESH, once) },
  'two renames while you stay': { run: stays(FRESH, twice) },
  'a rename there and back while you stay': {
    run: stays(OLD, async (at) => {
      await once(at);
      await at.rename('fresh', 'old');
    })
  },
  'back in the channel after another one is renamed too': { run: returned(FRESH, inTurn(...TWO)) },
  'back in the channel after another one is renamed first': { run: returned(FRESH, inTurn(...TWO.toReversed())) },
  'back in the channel after a swap of names': { run: both(returned('/groups/club/general2', inTurn(...SWAP)), saysOnly('old')) },
  'back in the other channel after a swap of names': { from: '/groups/club/side', run: both(returned(OLD, inTurn(['old', 'tmp'], ['side', 'old'], ['tmp', 'side2'])), saysOnly('side')) },
  'back in the voice channel after another one is renamed too': { from: '/groups/club?voice=talk', run: inVoice('/groups/club?voice=loud', inTurn(['talk', 'loud'], ['general', 'lobby']), true) },
  'back in the voice channel after a swap of names': { from: '/groups/club?voice=talk', run: inVoice('/groups/club?voice=den2', inTurn(...CALLS), true) },
  'back in a voice channel over a channel, both renamed': { from: DEN, run: inVoice('/groups/club/fresh?voice=loud', inTurn(['talk', 'loud'], ['old', 'fresh']), true) },
  'home pressed, then two channels are renamed': { run: left(HOME, '/', inTurn(...TWO)) },
  'another channel pressed before the next page came, after its new name was taken over': {
    from: '/groups/club/side',
    run: async (at) => {
      await at.leave();
      await at.renames(['old', 'tmp']);
      await at.renames(['side', 'old']);
      await at.page.locator('#group-channel-old').evaluate((a) => a.click());
      await wait(600);
      same(await at.path(), OLD, 'the channel that was pressed');
      await saysOnly('side')(at);
    }
  },
  'another group before the next page came, with a channel of the same name': {
    run: async (at) => {
      await at.leave();
      await at.rename('old', 'fresh');
      await at.page.evaluate(() => {
        history.pushState({ usr: null, key: 'band', idx: 2 }, '', '/groups/band/old');
        dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
      });
      await wait(1200);
      same([await at.path(), (await at.lines()) > 0], ['/groups/band/old', true], 'the channel of the other group');
    }
  },
  'two channels renamed at once while you stay': { run: stays(FRESH, atOnce(...TWO)) },
  'two channels renamed at once while you stay on a phone': { wide: false, run: stays(FRESH, atOnce(...TWO)) },
  'a swap of names at once while you stay': { run: both(stays('/groups/club/general2', atOnce(...SWAP)), saysOnly('old')) },
  'a swap of names while you stay': { run: both(stays('/groups/club/general2', inTurn(...SWAP)), saysOnly('old')) },
  'a swap of names at once while you stay in the other channel': { from: '/groups/club/side', run: both(stays(OLD, atOnce(['old', 'tmp'], ['side', 'old'], ['tmp', 'side2'])), saysOnly('side')) },
  'a voice and another channel renamed at once while you stay': { from: '/groups/club?voice=talk', run: inVoice('/groups/club?voice=loud', atOnce(['talk', 'loud'], ['old', 'fresh'])) },
  'a swap of voice names at once while you stay': { from: '/groups/club?voice=talk', run: inVoice('/groups/club?voice=den2', atOnce(...CALLS)) },
  'a voice channel and the one behind it renamed at once': { from: DEN, run: inVoice('/groups/club/fresh?voice=loud', atOnce(['talk', 'loud'], ['old', 'fresh'])) },
  'the channel behind an open voice channel is renamed': { from: DEN, run: inVoice('/groups/club/fresh?voice=talk', once) },
  'a rename while the connection is gone': { run: both(stays(FRESH, away(['old', 'fresh'])), saysOnly('old')) },
  'a rename while the connection is gone on a phone': { wide: false, run: both(stays(FRESH, away(['old', 'fresh'])), saysOnly('old')) },
  'three renames while the connection is gone': { run: both(stays(FRESH, away(['old', 'a'], ['a', 'b'], ['b', 'fresh'])), saysOnly('old')) },
  'a swap of names while the connection is gone': { run: both(stays('/groups/club/general2', away(...SWAP)), saysOnly('old')) },
  'two channels swap names while the connection is gone': { run: both(stays('/groups/club/side', away(['old', 'tmp'], ['side', 'old'], ['tmp', 'side'])), saysOnly('old')) },
  'the old name is taken while the connection is gone': { run: both(stays(FRESH, away(...TAKEN)), saysOnly('old')) },
  'the old name is taken while the connection is gone on a phone': { wide: false, run: both(stays(FRESH, away(...TAKEN)), saysOnly('old')) },
  'your channel takes a name while the connection is gone': { from: '/groups/club/side', run: both(stays(OLD, away(...TAKEN)), saysOnly('side')) },
  'a group rename while the connection is gone': { run: stays('/groups/crew/old', away(CREW)) },
  'a group and a channel renamed while the connection is gone': { run: both(stays('/groups/crew/fresh', away(CREW, ['old', 'fresh'])), saysOnly('old')) },
  'a rename while the connection is gone, heard after all': { run: both(stays(FRESH, awayThenHeard(...TAKEN)), saysOnly('old')) },
  'a swap while the connection is gone, heard after all': { run: both(stays('/groups/club/side', awayThenHeard(['old', 'tmp'], ['side', 'old'], ['tmp', 'side'])), saysOnly('old')) },
  'voice channels swap names while the connection is gone': { from: '/groups/club?voice=talk', run: inVoice('/groups/club?voice=den2', away(...CALLS)) },
  'home pressed, then a rename while the connection is gone': { run: left(HOME, '/', away(['old', 'fresh'])) },
  'back in the channel after a rename while the connection is gone': { run: returned(FRESH, away(['old', 'fresh'])) },
  'a rename while the connection is gone, with half a message written': {
    run: async (at) => {
      const box = at.page.locator('#chat-text');
      await box.click();
      await at.page.keyboard.type('half a message');
      const said = () => box.evaluate((one) => one.value ?? one.textContent);
      const before = await said();
      same(before.includes('half a message'), true, 'the message before');
      await stays(FRESH, away(...TAKEN))(at);
      same(await said(), before, 'the message after');
    }
  },
  'a message sent before the group is read again, after the old name is taken': {
    run: async (at) => {
      at.net.unread = [];
      await at.missed(...TAKEN);
      await at.page.locator('#chat-text').click();
      await at.page.keyboard.type('for the first one');
      await at.page.keyboard.press('Enter');
      await wait(300);
      same([await at.path(), at.net.said], [OLD, []], 'before the group is read again');
      const { unread } = at.net;
      at.net.unread = null;
      for (const go of unread) go();
      const line = at.page.locator(`#chat-lines [data-id="${NOW + 1001}-0"]`);
      await line.waitFor();
      const box = await at.page.locator('#chat-text').evaluate((one) => (one.value ?? one.textContent).trim());
      const shown = await line.innerText();
      same([await at.path(), at.net.said, box, shown.includes('for the first one')], [FRESH, [['uid-old', 'for the first one']], '', true], 'the message');
    }
  },
  'a channel hidden from you while the connection is gone': {
    run: async (at) => {
      at.net.club = { ...at.net.club, channels: at.net.club.channels.map((one) => (one.name === 'old' ? { ...one, name: 'secret' } : one)).filter((one) => one.name !== 'secret') };
      await at.missed();
      same([await at.path(), await at.lines(), (await at.page.locator('body').innerText()).includes('secret')], [OLD, 0, false], 'the hidden channel');
    }
  },
  'a group rename while you stay': { run: stays('/groups/crew/old', group) },
  'a group and a channel rename while you stay': {
    run: stays('/groups/crew/fresh', async (at) => {
      await group(at);
      await once(at);
    })
  },
  'a group rename while you read back and write': { count: 48, run: keeps('/groups/crew/old', group) },
  'a group rename while you read back and write on a phone': { wide: false, count: 48, run: keeps('/groups/crew/old', group) },
  'a channel rename while you read back and write': { count: 48, run: keeps(FRESH, once) },
  'a group rename while the pins are open': { count: 48, run: keeps('/groups/crew/old', group, (at) => at.page.locator('#group-pins-open').click()) },
  'a group rename while manage group is open': { club: { owner: true }, count: 48, run: keeps('/groups/crew/old', group, (at) => at.page.locator('#group-manage-open').click()) },
  'a group rename while the drawer is open on a phone': {
    wide: false,
    run: async (at) => {
      const seen = () => at.page.locator('#group-drawer').evaluate((one) => one.getBoundingClientRect().x < innerWidth);
      await at.page.locator('#group-drawer-open').click();
      await wait(600);
      same(await seen(), true, 'the drawer at the start');
      await group(at);
      await wait(600);
      same([await at.path(), await seen()], ['/groups/crew/old', true], 'the drawer after the rename');
      await at.back();
      same([await at.path(), await seen()], ['/groups/crew/old', false], 'one back');
    }
  },
  'a group and a channel renamed at once while you stay': { count: 48, run: keeps('/groups/crew/fresh', atOnce(CREW, ['old', 'fresh'])) },
  'a channel and a group renamed at once while you stay': { count: 48, run: keeps('/groups/crew/fresh', atOnce(['old', 'fresh'], CREW)) },
  'a group and a voice channel renamed at once while you stay': { from: '/groups/club?voice=talk', run: inVoice('/groups/crew?voice=loud', atOnce(CREW, ['talk', 'loud'])) },
  'a group renamed twice at once while you stay': { count: 48, run: keeps('/groups/band2/old', atOnce(CREW, ['club', 'band2'])) },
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
          const [name, one] = job;
          let at;
          try {
            at = await open(browser, one);
            await one.run(at);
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
