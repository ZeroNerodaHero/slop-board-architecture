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

const saidLine = (channel, uid, text, i) => ({ ...lineOf(channel, uid, 1001 + i), from: 'ann', text });

function answer(path, club, said = []) {
  const texts = club.channels.filter((one) => one.kind !== 'voice');
  if (path === '/api/me') return { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
  if (path.includes('/rt/ticket')) return { ticket: 'a'.repeat(32), ttl: 30 };
  if (path === '/api/groups/club') return club;
  if (path === '/api/groups/band') return { ...roomOf(), name: 'band', slug: 'band', title: 'band', tag: 200 };
  if (path === '/api/groups/band/messages') return answer('/api/groups/club/messages', roomOf());
  if (path === '/api/groups/club/messages') return Object.fromEntries(texts.map(({ name, uid }) => [name, [lineOf(name, uid, 1), lineOf(name, uid, 2), ...said.flatMap(([to, text], i) => (to === uid ? [saidLine(name, uid, text, i)] : []))]]));
  if (path === '/api/groups' || path === '/api/following' || path === '/api/dms') return [];
  if (path === '/api/notifications') return { settings: { follow: true, dm: true, chat: true, mention: true }, items: [] };
  if (path === '/api/news') return { posts: [] };
  if (path === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (path === '/api/boards') return { boards: [], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: NOW };
  return null;
}

async function open(browser, wide, from) {
  const context = await browser.newContext({ viewport: wide ? { width: 1280, height: 800 } : { width: 390, height: 844 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  const net = { waiting: [], sockets: [], club: roomOf(), said: [] };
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
    if (net.unread && new URL(route.request().url()).pathname === '/api/groups/club') await new Promise((go) => net.unread.push(go));
    const body = answer(new URL(route.request().url()).pathname, net.club, net.said);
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
  at.renames = async (...pairs) => {
    const frames = pairs.map(([channel, name]) => {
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
const both = (...runs) => async (at) => {
  for (const run of runs) await run(at);
};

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
