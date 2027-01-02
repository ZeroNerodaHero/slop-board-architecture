const playwright = process.env.LIST ? null : require('./browser');
const http = require('http');
const { availableParallelism } = require('os');
const { becomes, ENDS, OUTSIDE, site } = require('./manage-mock');
const { pressSave } = require('./save-key');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const [PART, PARTS] = (process.env.PART || '1/1').split('/').map(Number);
const LANES = Number(process.env.LANES || 4);
const NEXT_TAP_MS = 550;
const NO_ANSWER_MS = 20500;
const ROW_SAYS = 'when the row says';
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const same = (now, want, what) => {
  if (JSON.stringify(now) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(now)}, not ${JSON.stringify(want)}`);
};

const cutter = async (at) => {
  const server = http.createServer({ keepAliveTimeout: 60000 }, async (req, res) => {
    const { pathname } = new URL(req.url, BASE);
    if (!/^\/(api|chat|rt)\//.test(pathname)) {
      const from = await fetch(new URL(req.url, BASE));
      res.writeHead(from.status, { 'content-type': from.headers.get('content-type') ?? 'text/plain' });
      return res.end(Buffer.from(await from.arrayBuffer()));
    }
    let raw = '';
    for await (const part of req) raw += part;
    const answer = await at.respond(req.method, pathname, raw ? JSON.parse(raw) : null, req.headers['x-press']);
    if (!answer) return req.socket.destroy();
    res.writeHead(answer[0], { 'content-type': 'application/json' });
    return res.end(JSON.stringify(answer[1]));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { base: `http://127.0.0.1:${server.address().port}`, close: () => (server.closeAllConnections(), server.close()) };
};

async function open(browser, phone, { width = 1280, text = 100, height = 700, members = [], crowd = null, waits = null, set, cuts = false, path = '/groups/garden?manage', ready = '#chat-lines [data-line-actions]' } = {}) {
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
    await context.addInitScript(([ms, rowSays]) => {
      const limit = AbortSignal.timeout.bind(AbortSignal);
      const limits = [];
      const hold = () => {
        const one = new AbortController();
        limits.push(one);
        return one.signal;
      };
      window.giveUpNow = () => limits.splice(0).forEach((one) => one.abort(new DOMException('The operation timed out.', 'TimeoutError')));
      AbortSignal.timeout = (asked) => (asked === 20000 && ms === rowSays ? hold() : limit(asked === 20000 ? (window.givenUpMs ?? ms) : asked));
    }, [waits, ROW_SAYS]);
  if (text !== 100) await context.addInitScript((size) => localStorage.setItem('settings.textSize', String(size)), text);
  await context.routeWebSocket(/.*/, (socket) => {
    at.sockets.add(socket);
    socket.onMessage((raw) => {
      const { type, rev, topics = [] } = JSON.parse(raw);
      if (type === 'hello') socket.send(JSON.stringify({ type: 'ready', v: 1, beat: 20000 }));
      if (type === 'sub') socket.send(JSON.stringify({ type: 'subbed', rev, topics }));
    });
  });
  const front = cuts ? await cutter(at) : { base: BASE };
  if (cuts) context.on('close', front.close);
  const host = new URL(front.base).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  if (!cuts) await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const answer = await at.respond(route.request().method(), new URL(route.request().url()).pathname, route.request().postDataJSON?.());
    if (!answer) return route.abort('connectionreset').catch(() => undefined);
    const [status, body] = answer;
    return route.fulfill({ status, contentType: 'application/json', headers: { date: new Date().toUTCString() }, body: JSON.stringify(body) }).catch(() => undefined);
  });
  const page = await context.newPage();
  const pressed = [];
  page.on('request', (sent) => sent.headers()['x-press'] && pressed.push(`${sent.method()} ${new URL(sent.url()).pathname}`));
  page.setDefaultTimeout(10000);
  await page.goto(`${front.base}${path}`);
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
    pressed,
    until,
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
    becomes: (name) => becomes({ page, press, phone }, name),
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
    givesUp: () => page.evaluate(() => window.giveUpNow()),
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
    await it.told(phone ? `${what === 'name' ? 'group name' : what} not saved not allowed` : what === 'channel name' ? 'channel name not saved: not allowed' : 'not allowed');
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
const SILENT_MS = 700;
const heard = async (it, want, ms = 2500) => {
  if (!want) await wait(SILENT_MS);
  const end = Date.now() + ms;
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
  await wait(SILENT_MS);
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
const MUSIC_TOLD = { 'channel name': '#music name' };
const toldAs = (what, closes) => (closes && MUSIC_TOLD[what]) || what;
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
      await heard(it, new RegExp(`${named(toldAs(what, closes), 'refused').source}$`));
    };
    if (closes)
      CASES[`${what}: a refused save is told by name, settings closed`] = async (it) => {
        await starts(it, what, ['refused']);
        await settles(it, true, 1);
        await heard(it, named(toldAs(what, true), 'refused'));
      };
    if (!COOLDOWN[what]) continue;
    const [form, cooldown] = COOLDOWN[what];
    const again = async (it, ends) => {
      await starts(it, what, ends);
      await it.press(`#${form}-cancel`);
      await it.press(`#${FIELDS[what][3]}`);
      await it.press(`#${form}-cooldown-30`);
      await it.press(`#${form}-save`);
    };
    CASES[`${what}: the first save is refused, the same one opened again stores its cooldown: the name is told${how}`] = async (it) => {
      await again(it, ['refused']);
      await settles(it, closes, 2);
      same([STORED[what](it.at.room), cooldown(it.at.room)], [before, 30], 'what is stored');
      await heard(it, named(toldAs(what, true), 'refused'));
    };
    const atOnce = form === 'channel' ? 2 : 1;
    for (const twice of [false, true])
      CASES[`${what}: the first save is cut, the same one opened again: both go at once and are ${twice ? 'told when cut again' : 'stored, nothing is told'}${how}`] = async (it) => {
        await again(it, twice ? ['cut', 'cut', ...(atOnce === 2 ? ['cut'] : [])] : ['cut']);
        await settles(it, closes, 1);
        await it.out(atOnce);
        for (let i = 0; i < atOnce; i += 1) await it.answer();
        await heard(it, twice ? named(form === 'channel' ? `${toldAs(what, closes).split(' ')[0]} cooldown and name` : `${what} and cooldown`, 'cut') : null);
        same([STORED[what](it.at.room), cooldown(it.at.room)], twice ? [before, 0] : [`${before}two`, 30], 'what is stored');
      };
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
      await heard(it, new RegExp(`${named(`${what === 'channel' ? '#three' : what} cooldown`, 'refused').source}$`));
    };
const openedAs = async (it, word) => {
  await it.press('#manage-tab-channels');
  if (word) it.at.news('seers', {});
  await it.page.locator('#channel-open-music', { hasText: word ?? 'music' }).waitFor();
  await it.press('#channel-open-music');
  await it.page.locator('#channel-name').waitFor();
};
for (const hidden of [false, true])
  CASES[`channel: another owner gives a role to the ${hidden ? 'hidden ' : ''}channel whose form is open and untouched: it is lit and the row names it`] = async (it) => {
    it.at.room.channels[1].hidden = hidden;
    await openedAs(it, hidden ? 'hidden' : undefined);
    it.at.theirs('PUT /api/groups/garden/channels/music/roles', { roles: ['r1'], add: ['r1'], remove: [] });
    const lit = () => it.page.evaluate(() => [...['seers-everyone', 'role-r1', 'role-r2'].map((id) => document.getElementById(`channel-${id}`).ariaPressed), document.querySelector('[data-open] [aria-label^="only "]')?.ariaLabel].join());
    await it.until(lit, 'false,true,false,only helpers', 'who sees it');
    same(it.at.sent, [], 'what was sent');
  };
const litOf = (it) => () => it.page.evaluate(() => ['seers-everyone', 'role-r1', 'role-r2'].map((id) => document.getElementById(`channel-${id}`).ariaPressed).join());
for (const end of ['stored', 'taken back'])
  CASES[`channel: a role is on its way and the form is opened again: it is lit there, ${end}`] = async (it) => {
    const { into, again, cancel, save, now } = FORMS.channel;
    await into(it);
    await it.press('#channel-role-r1');
    await it.press(save);
    await it.out(1);
    await it.press(cancel);
    await it.press(again);
    await it.until(litOf(it), 'false,true,false', 'who sees it');
    await it.press(end === 'stored' ? '#channel-role-r2' : '#channel-role-r1');
    await it.press(save);
    await it.answer();
    await it.out(1);
    await it.answer();
    await heard(it, null);
    same([now(it.at.room), it.at.held.length], [{ name: 'music', cooldown: 0, seers: end === 'stored' ? 'r1,r2' : '' }, 0], 'what is stored');
  };
CASES['channel: everyone is on its way and the form is opened again: it is lit there, and the role picked again keeps the others out'] = async (it) => {
  const { again, cancel, save, now } = FORMS.channel;
  it.at.room.roles[0] = { ...it.at.room.roles[0], channels: ['music'] };
  await openedAs(it, '1 role');
  await it.press('#channel-seers-everyone');
  await it.press(save);
  await it.out(1);
  await it.press(cancel);
  await it.press(again);
  await it.until(litOf(it), 'true,false,false', 'who sees it');
  await it.press('#channel-role-r1');
  await it.press(save);
  await it.answer();
  await it.out(1);
  await it.answer();
  await heard(it, null);
  same([now(it.at.room), it.at.sent, it.at.held.length], [{ name: 'music', cooldown: 0, seers: 'r1' }, [[], ['r1']], 0], 'what is stored and sent');
};
CASES['channel: a role, a cooldown and a name are on their way and the form is opened again: it is lit there, refused they give way to what is stored and are saved once picked again'] = async (it, phone) => {
  const { into, again, cancel, save, now } = FORMS.channel;
  it.at.ends = ['refused', 'refused', 'refused'];
  await into(it);
  await it.press('#channel-role-r1');
  await it.press('#channel-cooldown-30');
  await it.write('channel-name', 'news');
  await it.press(save);
  await it.out(1);
  await it.press(cancel);
  await it.press(again);
  const shown = async () => [await litOf(it)(), await it.page.evaluate(() => [document.getElementById('channel-cooldown-30').ariaPressed, document.getElementById('channel-name').value].join())];
  await it.until(shown, ['false,true,false', 'true,news'], 'the form');
  for (let i = 0; i < 3; i += 1) {
    await it.out(1);
    await it.answer();
  }
  await heard(it, / ?not allowed$/);
  if (phone) await it.press('#group-manage-error-ok');
  same(await shown(), ['true,false,false', 'false,music'], 'the form once they were refused');
  await it.press('#channel-role-r1');
  await it.press('#channel-cooldown-30');
  await it.write('channel-name', 'news');
  await it.press(save);
  for (let i = 0; i < 3; i += 1) {
    await it.out(1);
    await it.answer();
  }
  await heard(it, null);
  same([now(it.at.room), it.at.held.length], [{ name: 'news', cooldown: 30, seers: 'r1' }, 0], 'what is stored');
};
for (const hidden of [false, true])
  CASES[`channel: a role is saved but another owner gave another one${hidden ? ' to the hidden channel' : ''} unheard: that one is lit and the next cooldown leaves it`] = async (it, phone) => {
    const { save, now } = FORMS.channel;
    const { room } = it.at;
    room.channels[1].hidden = hidden;
    it.at.ends = ['left'];
    await openedAs(it, hidden ? 'hidden' : undefined);
    await it.press('#channel-role-r1');
    await it.press(save);
    await it.out(1);
    room.channels[1].hidden = false;
    room.roles[1] = { ...room.roles[1], channels: ['music'] };
    await it.answer();
    await heard(it, /changed somewhere else$/);
    if (phone) await it.press('#group-manage-error-ok');
    const lit = () => it.page.evaluate(() => ['seers-everyone', 'role-r1', 'role-r2'].map((id) => document.getElementById(`channel-${id}`).ariaPressed).join());
    await it.until(lit, 'false,false,true', 'who sees it');
    await it.press('#channel-cooldown-30');
    await it.press(save);
    await it.out(1);
    await it.answer();
    same([now(room), it.at.sent, it.at.held.length], [{ name: 'music', cooldown: 30, seers: 'r2' }, [['r1'], 30], 0], 'what is stored and sent');
  };
for (const hidden of [true, false])
  for (const [part, picks, sent] of [
    ['name', (it) => it.write('channel-name', 'news'), 'news'],
    ['cooldown', (it) => it.press('#channel-cooldown-30'), 30]
  ])
    CASES[`channel: everyone is on its way from a channel that was ${hidden ? 'hidden' : 'kept to a role'}, another owner keeps it to a role, a ${part} is saved and the line breaks: the ${part} goes alone and the line stands`] = async (it) => {
      const { save, now } = FORMS.channel;
      const { room } = it.at;
      if (hidden) room.channels[1].hidden = true;
      else room.roles[0] = { ...room.roles[0], channels: ['music'] };
      it.at.ends = ['cut'];
      await openedAs(it, hidden ? 'hidden' : '1 role');
      await it.press('#channel-seers-everyone');
      await it.press(save);
      await it.out(1);
      it.at.theirs('PUT /api/groups/garden/channels/music/roles', { roles: ['r2'], add: ['r2'], remove: ['r1'] });
      await it.until(litOf(it), 'false,false,true', 'who sees it');
      await picks(it);
      await it.press(save);
      await it.answer();
      await it.out(1);
      await it.answer();
      await heard(it, /visibility.*could not reach the server$/);
      same([now(room).seers, it.at.sent, it.at.held.length, await litOf(it)()], ['r2', [[], sent], 0, 'false,false,true'], 'what is stored, sent and lit');
    };
const carries = async (it, first, reopened, ends = []) => {
  const { into, again, cancel, save } = FORMS.channel;
  it.at.ends = ['cut', ...ends];
  await into(it);
  await first(it);
  await it.press(save);
  await it.out(1);
  await it.press(cancel);
  await it.press(again);
  await reopened(it);
  await it.press(save);
  await it.answer();
  await it.out(2);
};
const endsAs = async (it, wants, sent) => {
  await it.answer();
  await it.answer();
  await it.out(1);
  await it.answer();
  same([FORMS.channel.now(it.at.room), it.at.sent, it.at.held.length], [wants, sent, 0], 'what is stored and sent');
};
CASES['channel: a role is saved, the form is opened again and saved, the line breaks: the next cooldown leaves the role'] = async (it) => {
  await carries(it, (it) => it.press('#channel-role-r1'), (it) => it.press('#channel-cooldown-30'));
  await it.press('#channel-cooldown-60');
  await it.press('#channel-save');
  await endsAs(it, { name: 'music', cooldown: 60, seers: 'r1' }, [['r1'], ['r1'], 30, 60]);
  await heard(it, null);
};
CASES['channel: a cooldown is saved, the form is opened again and saved, the line breaks: the next role leaves the cooldown'] = async (it) => {
  await carries(it, (it) => it.press('#channel-cooldown-30'), (it) => it.press('#channel-role-r1'));
  await it.press('#channel-role-r2');
  await it.press('#channel-save');
  await endsAs(it, { name: 'music', cooldown: 30, seers: 'r1,r2' }, [30, ['r1'], 30, ['r1', 'r2']]);
  await heard(it, null);
};
CASES['channel: a name is saved, the form is opened again and saved, the line breaks: the old name saved again is stored'] = async (it) => {
  await carries(it, (it) => it.write('channel-name', 'news'), (it) => it.press('#channel-cooldown-30'));
  await it.write('channel-name', 'second');
  await it.press('#channel-save');
  await it.write('channel-name', 'music');
  await it.press('#channel-save');
  await endsAs(it, { name: 'music', cooldown: 30, seers: '' }, ['news', 30, 'news', 'music']);
  await heard(it, null);
};
CASES['channel: a name is saved, the form is opened again and saved, the line breaks and the name is refused: it is told after the next cooldown'] = async (it) => {
  await carries(it, (it) => it.write('channel-name', 'news'), (it) => it.press('#channel-cooldown-30'), [null, 'refused']);
  await it.press('#channel-cooldown-60');
  await it.press('#channel-save');
  await endsAs(it, { name: 'music', cooldown: 60, seers: '' }, ['news', 30, 'news', 60]);
  await heard(it, named('#music name', 'refused'));
};
CASES['about and tab title: both refused after settings is closed: both are told, one after the other, and the open notice keeps its words'] = async (it) => {
  await starts(it, 'about', ['refused', 'refused']);
  await it.into('about', 'group-tab-title');
  await it.type('group-tab-title', 'two');
  await it.keys('Enter');
  await it.out(2);
  await settles(it, true, 1);
  await heard(it, /^about not saved not allowed$/);
  await it.named('about not saved', 'not allowed');
  await it.answer();
  await wait(1000);
  await it.named('about not saved', 'not allowed');
  same(await it.notices(), 1, 'how many notices once the second one is refused');
  await it.press(`${TOLD}-ok`);
  await heard(it, /^tab title not saved not allowed$/);
  await it.named('tab title not saved', 'not allowed');
  same(await it.notices(), 1, 'how many notices after ok');
  await wait(NEXT_TAP_MS);
  await closes(it, 'ok', it.path());
};
CASES['three fields refused together after settings is closed: one notice for the three'] = async (it) => {
  it.at.ends = ['refused', 'refused', 'refused'];
  for (const [id, letters] of [['group-badge', 'A'], ['group-about', 'two'], ['group-tab-title', 'two']]) {
    await it.into('about', id);
    await it.type(id, letters);
    await it.keys('Enter');
  }
  await it.out(3);
  await it.press('#group-manage-close');
  await it.gone('group-manage');
  const path = it.path();
  it.at.held.splice(0).forEach((go) => go());
  await heard(it, /^changes not saved not allowed$/);
  await it.named('changes not saved', 'not allowed');
  await wait(1000);
  await it.named('changes not saved', 'not allowed');
  await closes(it, 'ok', path);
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
        await heard(it, new RegExp(`^garden · ${toldAs(what, true)} not saved${ENDS[end].says.source}`));
        same(await it.notices(), 1, 'how many notices');
        await closes(it, (i + LEFT_FOR.indexOf(to)) % 2 ? 'escape' : 'ok', path);
      };
    CASES[`${what}: stored after the group was left for ${to}: nothing is told`] = async (it) => {
      await leftWith(it, what, [null], to);
      await it.answer();
      await wait(SILENT_MS);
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
    await heard(it, /^garden · #musictwo cooldown not saved the channel is gone$/);
    await closes(it, 'ok', path);
  };
const PARTS_TOLD = {
  cooldown: ['#channel-cooldown-30'],
  visibility: ['#channel-role-r1'],
  'visibility and cooldown': ['#channel-role-r1', '#channel-cooldown-30']
};
for (const [part, picks] of Object.entries(PARTS_TOLD))
  for (const away of [false, true])
    CASES[`channel ${part}: refused once settings are closed${away ? ' and the group was left for home' : ''}: the notice names the channel`] = async (it) => {
      it.at.ends = picks.map(() => 'refused');
      await it.fromList();
      await it.into('channels', 'channel-name', 'channel-open-music');
      for (const pick of picks) await it.press(pick);
      await it.press('#channel-save');
      await it.out(1);
      if (away) {
        await it.leaves();
        await it.goes('home');
      } else {
        await it.press('#group-manage-close');
        await it.gone('group-manage');
      }
      const path = it.path();
      for (const [i] of picks.entries()) {
        if (i) await it.out(1);
        await it.answer();
      }
      const title = `${away ? 'garden · ' : ''}#music ${part} not saved`;
      await heard(it, new RegExp(`^${title} not allowed$`));
      await it.named(title, 'not allowed');
      await closes(it, 'ok', path);
    };
const LOOKS = {
  refused: () => [503, { error: 'server trouble' }],
  dropped: () => null
};
const TAKES_ITS_NAME = {
  'its name went to another channel': (channels) => {
    const [, music] = channels;
    channels.push({ ...music, uid: 'u3' });
    channels[1] = { ...music, name: 'tunes' };
  },
  'it was deleted and made again': (channels) => channels.splice(1, 1, { ...channels[1], uid: 'u9', cooldown: 0 })
};
const TWO_PARTS = {
  name: [(it) => it.press('#channel-cooldown-30'), (it) => it.write('channel-name', 'two'), { name: 'two' }],
  cooldown: [(it) => it.write('channel-name', 'one'), (it) => it.press('#channel-cooldown-30'), { cooldown: 30 }]
};
const savesAndLeaves = async (it, first, second) => {
  await it.fromList();
  await it.into('channels', 'channel-name', 'channel-open-music');
  await first(it);
  await it.press('#channel-save');
  await it.out(1);
  await second(it);
  await it.press('#channel-save');
  await it.leaves();
};
for (const [part, [first, second, wants]] of Object.entries(TWO_PARTS))
  for (const [happens, takes] of Object.entries(TAKES_ITS_NAME))
    for (const [end, look] of Object.entries(LOOKS))
      CASES[`channel ${part}: waits, the group is left, ${happens}, the look is ${end}: no other channel is written`] = async (it) => {
        const { channels } = it.at.room;
        it.at.newsFirst = true;
        await savesAndLeaves(it, first, second);
        takes(channels);
        const before = structuredClone(channels);
        it.at.look = look;
        await it.answer();
        await it.out(1);
        await it.answer();
        same(channels, before.map((one) => (one.uid === 'u2' ? { ...one, ...wants } : one)), 'the channels');
        await heard(it, before.some(({ uid }) => uid === 'u2') ? null : new RegExp(`^garden · ${wants.cooldown ? '#one' : '#music'} ${part} not saved no such channel$`));
      };
CASES['channel name: saved twice, the group is left and the look still has the old name: the second press is stored'] = async (it) => {
  const old = structuredClone(it.at.room);
  await savesAndLeaves(it, (at) => at.write('channel-name', 'one'), (at) => at.write('channel-name', 'two'));
  it.at.look = () => [200, old];
  await it.answer();
  await it.out(1);
  await it.answer();
  same([it.at.sent, it.at.room.channels[1].name], [['one', 'two'], 'two'], 'what was sent and what is stored');
  await heard(it, null);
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
CASES['the longest name of a group and two fields that waited together fit in one notice after the group was left for home'] = async (it) => {
  const name = 'mossgardenmossgardenmossgardenmo';
  it.at.room.title = name;
  it.at.ends = ['refused', 'refused', 'refused'];
  await it.large();
  await it.fromList();
  for (const [id, letters] of [['group-badge', 'A'], ['group-about', 'two'], ['group-tab-title', 'two']]) {
    await it.into('about', id);
    await it.type(id, letters);
    await it.keys('Enter');
  }
  await it.out(3);
  await it.leaves();
  await it.goes('home');
  await it.answer();
  await heard(it, new RegExp(`^${name} · badge not saved not allowed$`));
  await it.answer();
  await it.answer();
  await wait(1000);
  await it.press(`${TOLD}-ok`);
  await heard(it, new RegExp(`^${name} · about and tab title not saved not allowed$`));
  same(await it.notices(), 1, 'how many notices');
  same(await it.fits(), true, 'the notice fits');
};
for (const what of ['about', 'channel name']) {
  CASES[`${what}: refused after the group was left and opened again: told once, without its name`] = async (it) => {
    await leftWith(it, what, ['refused'], 'home');
    await it.press('a[href^="/groups/garden"]:visible >> nth=0');
    await it.room();
    const path = it.path();
    await it.answer();
    await heard(it, new RegExp(`^${toldAs(what, true)} not saved not allowed$`));
    await closes(it, 'ok', path);
    await it.leaves(true);
    await wait(SILENT_MS);
    same([await it.said(), await it.notices()], ['', 0], 'after the page was left');
  };
  CASES[`${what}: refused while somebody else is logged in: nothing is told`] = async (it) => {
    await leftWith(it, what, ['refused'], 'home');
    await it.becomes('pal1');
    await it.answer();
    await wait(SILENT_MS);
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
    await typesAbout(it, ['cut', 'cut']);
    await pane(it, 'end');
    await it.answer();
    await it.out(1);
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
    await sees(it, 'the server said no', ['not saved: the server said no'], 'the line and the notices');
  },
  'the end, two fields refused: one notice after the other and one line': async (it) => {
    await twoFail(it);
    await pane(it, 'end');
    await it.answer();
    await sees(it, DENIED, [NAMED], 'after the first answer');
    await it.answer();
    await sees(it, BOTH, [NAMED], 'after the second answer, the notice still up');
    await it.press('#group-manage-notice-ok');
    await sees(it, BOTH, ['tab title not saved: server trouble'], 'after ok');
    await wait(1100);
    await it.keys('Escape');
    await sees(it, BOTH, [], 'after escape');
  },
  'a switch refused in sight, then a field out of sight: the notice names the field as the line does': async (it) => {
    await typesAbout(it, ['refused']);
    await pane(it, 'top');
    await switches(it);
    await sees(it, 'the server said no', [], 'after the switch');
    await pane(it, 'end');
    await it.answer();
    await sees(it, `nsfw not saved: the server said no; ${NAMED}`, [NAMED], 'after the field');
  },
  'the end, a switch and a field refused: one notice after the other, the field by name': async (it) => {
    await typesAbout(it, ['refused']);
    await pane(it, 'end');
    await switches(it);
    await sees(it, 'the server said no', ['not saved: the server said no'], 'after the switch');
    await it.answer();
    await sees(it, `nsfw not saved: the server said no; ${NAMED}`, ['not saved: the server said no'], 'after the field');
    await it.press('#group-manage-notice-ok');
    await sees(it, `nsfw not saved: the server said no; ${NAMED}`, [NAMED], 'after ok');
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
const QUESTION = '#manage-channel-delete-music';
const QUESTION_WORDS = 'delete #music?: the channel goes.';
const asksToDelete = async (it) => {
  await it.press('#manage-tab-channels');
  await it.press('#channel-open-music');
  await it.press('#channel-delete');
  await it.page.locator(`${QUESTION}-yes`).waitFor();
};
const BEHIND = [true, false].flatMap((phone) => ['yes', 'no'].map((says) => [`refused behind a question, then ${says}: told in front of it, once`, phone, async (it) => {
  if (!phone) await listens(it);
  await it.into('about', ABOUT);
  it.at.ends = ['refused'];
  await it.type(ABOUT, 'two');
  await it.keys('Enter');
  await it.out(1);
  await asksToDelete(it);
  await it.answer();
  const line = phone ? '' : NAMED;
  await sees(it, line, [QUESTION_WORDS, NAMED], 'the line and the windows in front');
  if (!phone) same((await toldSince(it)).filter((words) => words.startsWith('about')), ['about not saved not allowed'], 'what a screen reader is told');
  await it.press(phone ? '#group-manage-error-ok' : '#group-manage-notice-ok');
  await sees(it, line, [QUESTION_WORDS], 'after ok');
  same(await it.page.evaluate(() => document.activeElement.closest('dialog')?.id), QUESTION.slice(1), 'the window with the focus after ok');
  await it.press(`${QUESTION}-${says}`);
  await sees(it, says === 'no' ? line : phone ? '' : 'delete #music: the server said no', says === 'no' ? [] : phone ? ['#music not deleted: the server said no'] : [], `after ${says}`);
}]));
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
  'a deleted channel': ['#music not deleted', 'channels', ['#channel-open-music', '#channel-delete', '#manage-channel-delete-music-yes'], undefined, 'delete #music: the server said no'],
  'a new role': ['not added', 'roles', ['#role-add']],
  'a deleted role': ['not deleted', 'roles', ['#role-row-r1', '#role-delete', '#role-delete-confirm-yes']],
  'a switch': ['not saved', 'about', ['#group-adult']]
};
const pressed = ([what, tab, presses, end, line]) => async (it, phone) => {
  if (end) it.at.ends = [end];
  const why = end ? DENIED : 'the server said no';
  const stands = phone ? '' : (line ?? why);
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
  await sees(it, stands, [`${what}: ${why}`], 'the line and the notices');
  same(await toldSince(it), [`${what} ${why}`], 'what a screen reader is told');
  await it.press(phone ? '#group-manage-error-ok' : '#group-manage-notice-ok');
  await sees(it, stands, [], 'after ok');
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
  'delete a channel': { tab: 'channels', go: steps('#channel-open-music', '#channel-delete', '#manage-channel-delete-music-yes'), says: 'delete #music', phoneSays: '#music not deleted', stored: ({ room }) => room.channels.length === 1, hides: '[data-channel=music]' },
  'add a role': { tab: 'roles', go: on('#role-add'), busy: true, says: 'not added', stored: ({ room }) => room.roles.length === 3, shows: '#role-form' },
  'delete a role': { tab: 'roles', go: steps('#role-row-r1', '#role-delete', '#role-delete-confirm-yes'), busy: true, says: 'not deleted', stored: ({ room }) => room.roles.length === 1, hides: '#role-form' },
  'give a role': { tab: 'members', go: menu('give pal1 a role', 'r2'), says: 'not saved', stored: ({ room }) => room.holders.r2?.includes('pal1') === true, shows: '[data-member=pal1] [data-held=keepers]' },
  'take a role': { tab: 'members', go: on('[aria-label="take helpers from pal1"]'), says: 'not saved', stored: ({ room }) => room.holders.r1.length === 0, hides: '[data-member=pal1] [data-held=helpers]' },
  'time a member out': { tab: 'members', go: menu('time pal1 out', '600'), says: 'not saved', stored: ({ lists }) => lists.timeouts[0].name === 'pal1', shows: '#timeout-lift-pal1' },
  'lift a timeout in members': { tab: 'members', go: on('#timeout-lift-pal2'), says: 'not lifted', stored: ({ lists }) => lists.timeouts.length === 0, hides: '#timeout-lift-pal2' },
  kick: { tab: 'members', go: on('[aria-label="kick pal1"]'), says: 'not kicked', stored: ({ room }) => room.roster.length === 3, hides: '[data-member=pal1]' },
  'ban a member': { tab: 'members', go: on('[aria-label="ban pal1"]'), says: 'not banned', stored: ({ lists }) => lists.bans[0]?.name === 'pal1', hides: '[data-member=pal1]' },
  'transfer the group': { tab: 'members', go: steps('#transfer-owner-pal1', '#transfer-owner-pal1-confirm-yes'), says: 'not transferred', stored: ({ room }) => !room.owner, hides: '#transfer-owner-pal1' },
  'remove an owner': { tab: 'members', go: on('[aria-label="remove fo3 as owner"]'), says: 'not saved', stored: ({ room }) => !room.roster.find(({ name }) => name === 'fo3').owner, hides: '[aria-label="remove fo3 as owner"]' },
  'lift a timeout': { tab: 'timeouts', go: on('#timeouts-lift-pal2'), says: 'lift timeout pal2', stored: ({ lists }) => lists.timeouts.length === 0, hides: '#timeouts-lift-pal2' },
  'extend a timeout': { tab: 'timeouts', go: menu('extend pal2', '3600'), says: 'extend timeout pal2', stored: ({ lists }) => lists.timeouts[0]?.until > Date.now() / 1000 + 5000 },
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
  'approve an ask': { tab: 'bans', go: on('#request-approve-fo4'), busy: true, says: 'not approved', lineSays: 'fo4 not approved', stored: ({ lists, room }) => lists.asks.length === 0 && room.roster.length === 5, hides: '#request-approve-fo4' },
  'deny an ask': { tab: 'bans', go: on('#request-deny-fo4'), busy: true, says: 'not denied', lineSays: 'fo4 not denied', stored: ({ lists }) => lists.asks.length === 0, hides: '#request-deny-fo4' },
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
    told: 'not saved no answer | rename emote wave no answer',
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
const tells = (it) => it.page.evaluate(() => [...new Set([...document.querySelectorAll('p#group-manage-error, dialog#group-manage-error, #group-action-error, #member-info-roles-error, #channel-make-status, #channel-edit-status, #timeouts-error-dialog, #bans-error-dialog, #emote-error, #emote-error-dialog, #automod-error-dialog, #room-leave-confirm-error-dialog, #group-share-error')].map((box) => box.innerText.replace(/\bok\b\s*$/, '').replace(/:/g, '').replace(/\s+/g, ' ').trim()).filter(Boolean))].join(' | '));
const within = async (read, want, what, ms = PATIENT_MS) => {
  const end = Date.now() + ms;
  let now = await read();
  while (now !== want && Date.now() < end) {
    await wait(50);
    now = await read();
  }
  same(now, want, what);
};
const pressOne = async (it, { tab, go }, loses) => {
  if (tab) {
    await it.page.locator('#group-manage').waitFor();
    if (await it.page.locator(`#manage-tab-${tab}`).isVisible()) await it.press(`#manage-tab-${tab}`);
  }
  it.at.loses = loses;
  await go(it);
};
const presses = async (it, one, loses) => {
  await pressOne(it, one, loses);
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
      const isPhone = it.page.viewportSize().width < 768;
      await within(() => tells(it), one.told ?? `${(isPhone ? one.phoneSays : one.lineSays) ?? one.says} no answer`, 'what is told');
      if (one.told) same(await it.page.evaluate(() => [document.querySelectorAll('dialog[open][id$=error-dialog]').length, document.getElementById('emote-error').getAttribute('aria-live')]), [1, null], 'the notices, and the line for readers beside them');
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
const LONG_ROLE = 'keepersofthegardenandthelounge12';
const BLIND = { kick: 'kick pal1', 'ban a member': 'ban pal1', 'time a member out': 'time out pal1', 'give a role': `give role ${LONG_ROLE}`, 'delete a channel': 'delete #music', 'approve an ask': 'approve fo4' };
const insideItsBox = (it) => it.page.evaluate(() => [...document.querySelectorAll('#group-manage-error, #group-manage-error h2')].every((box) => box.scrollWidth <= box.clientWidth));
const warns = async (it, id) => same(await it.page.locator(`#${id}-icon`).count(), 1, 'the warning mark');
ENDLESS.push(
  ['nsfw switch: no answer and told after 20 seconds', { crowd: 'public' }, async (it) => {
    await presses(it, ASKS['nsfw switch'], 'request');
    await wait(18500);
    same(await tells(it), '', 'what is told after 18.5 seconds');
    await within(() => tells(it), 'not saved no answer', 'what is told after 20 seconds');
  }],
  ...Object.entries(BLIND).map(([what, words]) => [`${what}: no answer and the group cannot be read: what was tried is told, without a verdict`, { crowd: 'public', waits: GIVEN_UP_MS, set: ({ room }) => (room.roles[1].name = LONG_ROLE) }, async (it, phone) => {
    await presses(it, ASKS[what], 'answer');
    it.at.readsFail = true;
    await within(() => tells(it), `${words} no answer`, 'what is told');
    same(await insideItsBox(it), true, 'the words stay inside');
    if (phone) await warns(it, 'group-manage-error');
    same(it.at.asked.length, 1, 'what was sent');
  }]),
  ['a kick and a ban, settings closed: no answer and the group cannot be read: two notices, one after the other, without a verdict', { crowd: 'public', waits: GIVEN_UP_MS * 2 }, async (it) => {
    await presses(it, KICK, 'answer');
    await wait(NEXT_TAP_MS);
    await it.press('[aria-label="ban fo3"]');
    await within(async () => it.at.asked.length, 2, 'what was sent');
    it.at.readsFail = true;
    await it.press('#group-manage-close');
    await it.gone('group-manage');
    for (const words of ['kick pal1 no answer', 'ban fo3 no answer']) {
      await within(() => tells(it), words, 'what is told', 14000);
      await wait(words.startsWith('kick') ? 1500 : 0);
      same([await tells(it), await it.notices()], [words, 1], 'what is told later and how many notices');
      await warns(it, 'group-action-error');
      await wait(NEXT_TAP_MS);
      await it.press('#group-action-error-ok');
    }
    await wait(SILENT_MS);
    same(await tells(it), '', 'what is told at the end');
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
const inLineMenu = async (it, action) => {
  const item = it.page.locator('[role=menuitem]').getByText(action, { exact: true });
  for (let i = 0; i < 20 && !(await item.isVisible()); i += 1) {
    await it.page.evaluate(() => [...document.querySelectorAll('#chat-lines [data-line-actions] button[aria-label="more"]')].at(-1)?.click());
    await wait(300);
  }
  return item;
};
const fromLine = (action) => async (it) => {
  const item = await inLineMenu(it, action);
  await item.click();
  const yes = `#mod-${action === 'time out' ? 'timeout' : action.split(' ')[0]}-yes`;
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
  timeout: { go: fromLine('time out'), says: 'not saved', stored: ({ lists }) => lists.timeouts[0].name === 'pal1' },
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
const editMusic = async (it) => {
  if (!(await it.page.locator('#group-channel-music, #group-channels [aria-current=page]').first().isVisible())) await drawer(it);
  await it.page.locator('#group-channels li', { hasText: '#music' }).hover();
  await it.press('#channel-edit-music');
  await it.page.locator('#channel-edit-name').waitFor();
};
const chatPress = async (it, one, loses) => {
  it.at.loses = loses;
  await one.go(it);
  await within(async () => it.at.asked.length, 1, 'what was sent');
  it.at.reads = 0;
};
Object.assign(FROM_CHAT, {
  'rename a channel': {
    go: async (it) => {
      await editMusic(it);
      await it.page.locator('#channel-edit-name').fill('songs');
      await it.press('#channel-edit-submit');
    },
    busy: true,
    says: 'not saved',
    stored: ({ room }) => room.channels[1].name === 'songs',
    gone: '#channel-edit',
    opens: 6
  },
  'describe a channel': {
    go: async (it) => {
      await editMusic(it);
      await it.page.locator('#channel-edit-about').fill('the best bits');
      await it.press('#channel-edit-submit');
    },
    busy: true,
    says: 'not saved',
    stored: ({ room }) => room.channels[1].about === 'the best bits',
    gone: '#channel-edit'
  }
});
for (const [menu, open, entries] of [
  ['a message', (it) => inLineMenu(it, 'kick'), '[role=menuitem]'],
  ['a person', async (it) => {
    await drawer(it);
    await it.page.mouse.move(200, 5);
    await it.page.locator('[data-member=pal1]').hover();
    await it.page.locator('[data-card-action]').first().waitFor();
  }, '[data-card-action]']
])
  ENDLESS.push([`the menu of ${menu} and the question it opens say time out in two words`, { crowd: 'public', path: '/groups/garden' }, async (it) => {
    await open(it);
    const entry = it.page.locator(entries).filter({ hasText: /^(time ?out)$/ }).or(it.page.locator(`${entries}[aria-label="time out"], ${entries}[aria-label="timeout"]`)).first();
    same(await entry.evaluate((one) => one.getAttribute('aria-label') ?? one.innerText.trim()), 'time out', 'the entry');
    await entry.click();
    await it.page.locator('#mod-timeout-yes').waitFor();
    same(await it.page.locator('#mod-timeout-yes').innerText(), 'time out', 'the yes of the question');
    same(await it.page.locator('#mod-timeout h2').innerText(), 'time out pal1?', 'the heading of the question');
  }]);
ENDLESS.push(['the info of a person says time out in two words', { crowd: 'public', path: '/groups/garden' }, async (it) => {
  await fromCard('info')(it);
  await it.page.locator('#member-info').getByRole('button', { name: 'kick', exact: true }).waitFor();
  same(await it.page.locator('#member-info button').evaluateAll((all) => all.map((one) => one.innerText.trim()).filter((words) => words.startsWith('time'))), ['time out'], 'the button');
}]);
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
const olderTimeout = (seconds, known) => (at) => {
  const { lists, room } = at;
  const until = Math.floor(Date.now() / 1000) - 300 + seconds;
  lists.timeouts.push({ ...lists.timeouts[0], name: 'pal1', until, by: 'fo3', created_at: until - seconds });
  if (known) room.roster.find(({ name }) => name === 'pal1').timeout = until;
  else at.look = () => [200, { ...room, roster: room.roster.filter(({ name }) => name !== 'pal1'), roster_next: 'more' }];
};
ENDLESS.push(
  ...[
    ['the server breaks', 600, 'broken', 'not saved server trouble'],
    ['not done', 600, 'request', 'not saved no answer'],
    ['done', 600, 'answer', ''],
    ['not done, the older one is of another length', 3600, 'request', 'not saved no answer'],
    ['not done, the older one is in the list', 600, 'request', 'not saved no answer', true]
  ].map(([how, seconds, loses, words, known]) => [
    `timeout over an older one of another manager: no answer and ${how}: ${words ? 'told once' : 'nothing is told'}`,
    { crowd: 'public', waits: GIVEN_UP_MS, set: olderTimeout(seconds, known), path: '/groups/garden' },
    async (it) => {
      await chatPress(it, FROM_CHAT.timeout, loses);
      if (!words) await wait(GIVEN_UP_MS + 1000);
      await within(() => tells(it), words, 'what is told');
      await quietNow(it);
      same([await tells(it), it.at.asked.length], [words, 1], 'what is told later and what was sent');
    }
  ])
);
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
  join: { go: inHead('#group-join'), set: outsider(), says: 'join group', stored: ({ room }) => room.mine, shows: '#room-leave' },
  'ask to join a private group': { crowd: 'private', go: inHead('#group-join'), set: outsider(ofPrivate(false)), says: 'ask to join', stored: ({ room }) => room.join.pending, shows: '#group-join-pending' },
  'cancel an ask to join': { crowd: 'private', go: inHead('#group-join-cancel'), set: outsider(ofPrivate(true)), says: 'cancel ask', stored: ({ room }) => !room.join.pending, shows: '#group-join' },
  leave: { go: inHead('#room-leave', '#room-leave-confirm-yes'), set: plainMember, says: 'leave group', stored: ({ room }) => !room.mine, shows: '#group-join', holds: '#room-leave-confirm-no' },
  'leave a private group': { crowd: 'private', go: inHead('#room-leave', '#room-leave-confirm-yes'), set: plainMember, says: 'leave group', stored: ({ room }) => !room.mine, shows: '#group-join', only: 'once' },
  'leave as the last one': { go: inHead('#room-leave', '#room-leave-confirm-yes'), set: ({ room }) => Object.assign(room, { members: 1 }), says: 'leave group', stored: ({ room }) => !room.mine, shows: '#groups-search', to: '/groups', only: 'done' },
  'share a private group': { crowd: 'private', go: inHead('#group-share-open'), says: 'link not made', stored: ({ lists }) => lists.invites.length === 2, shows: '#group-share-dialog-preview', only: 'here' }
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
const ASK = MEMBERSHIP['ask to join a private group'];
ENDLESS.push(['ask to join a private group: no answer and told, then it lands late: the page shows it', { crowd: 'private', waits: GIVEN_UP_MS, set: ASK.set, path: '/groups/garden', ready: '#group-room' }, async (it) => {
  await chatPress(it, ASK, 'request');
  await within(() => tells(it), `${ASK.says} no answer`, 'what is told');
  same(await it.page.locator(ASK.shows).count(), 0, 'whether the page shows the ask before it lands');
  it.at.room.join = { pending: true };
  it.at.news('join_request', { name: 'ann' });
  await within(() => it.page.locator(ASK.shows).count(), 1, 'whether the page shows the ask');
  same([await tells(it), it.at.asked.length], [`${ASK.says} no answer`, 1], 'what the notice says and what was sent');
}]);
ENDLESS.push(['leave: no answer and not done, the group was left for home: told once, with the name of the group', { ...FROM_LINE, waits: 14000, set: plainMember, ready: '#group-room' }, async (it) => {
  await it.fromList(false);
  await chatPress(it, MEMBERSHIP.leave, 'request');
  await wait(10500);
  await it.press('#room-leave-confirm-no');
  await it.leaves(true);
  await it.goes('home');
  await within(() => tells(it), 'garden · leave no answer', 'what is told', 14000);
  same([await it.notices(), it.at.asked.length], [1, 1], 'how many notices and requests');
}]);
ENDLESS.push(['cancel an ask to join: no answer and not done, the group was left for home: told once, with the name of the group', { ...FROM_LINE, crowd: 'private', set: outsider(ofPrivate(true)), ready: '#group-room' }, async (it) => {
  await it.fromList(false);
  await chatPress(it, MEMBERSHIP['cancel an ask to join'], 'request');
  await it.leaves(true);
  await it.goes('home');
  await within(() => tells(it), 'garden · cancel ask no answer', 'what is told', 14000);
  same([await it.notices(), it.at.asked.length], [1, 1], 'how many notices and requests');
}]);
for (const [what, notice] of [['leave', 'room-leave-confirm-error-dialog'], ['ask to join a private group', 'group-action-error']])
  ENDLESS.push([`${what}: no answer and the group cannot be read: what was tried is told over the page, without a verdict${what === 'leave' ? ', and after ok the question is there again' : ''}`, { crowd: MEMBERSHIP[what].crowd ?? 'public', waits: GIVEN_UP_MS, set: MEMBERSHIP[what].set, path: '/groups/garden', ready: '#group-room' }, async (it) => {
    await chatPress(it, MEMBERSHIP[what], 'answer');
    it.at.readsFail = true;
    await within(() => tells(it), `${MEMBERSHIP[what].says} no answer`, 'what is told');
    await warns(it, notice);
    same([it.at.asked.length, await it.page.locator('#room-leave-confirm[open]').count()], [1, what === 'leave' ? 1 : 0], 'what was sent and whether the question is open');
    if (what !== 'leave') return;
    await it.press(`#${notice}-ok`);
    await it.gone(notice);
    await wait(500);
    const answers = await it.page.locator('#room-leave-confirm[open] button:visible:enabled').allInnerTexts();
    same([answers.map((one) => one.trim()), await it.notices(), it.at.asked.length], [['keep', 'leave'], 1, 1], 'the answers of the question, how many windows and what was sent');
  }]);
const SHARE = { crowd: 'private', waits: GIVEN_UP_MS, path: '/groups/garden', ready: '#group-room' };
const sharesAgain = async (it) => {
  await it.context.route('**/api/groups/garden/invites/share', (route) => {
    it.at.asked.push('again');
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ code: 'share', url: '/join/share' }) });
  });
  await wait(NEXT_TAP_MS);
  await MEMBERSHIP['share a private group'].go(it);
  await it.page.locator('#group-share-dialog-preview').first().waitFor({ state: 'attached' });
  same([await tells(it), it.at.asked.length], ['', 2], 'what is told and sent when the window is opened again');
};
const shares = async (it) => {
  await it.press('#group-share-error-ok');
  await it.gone('group-share-dialog');
  await sharesAgain(it);
};
ENDLESS.push(
  ['share a private group, not a keeper: no answer and not known: the link is not shown, opened again it is', { ...SHARE, set: ({ room }) => Object.assign(room, { owner: false, shield: { ...room.shield, keeper: false } }) }, async (it) => {
    await chatPress(it, MEMBERSHIP['share a private group'], 'answer');
    await within(() => tells(it), 'link not shown open the window again', 'what is told');
    same([it.at.asked.length, it.at.reads], [1, 0], 'what was sent and read');
    await shares(it);
  }],
  ['share a private group: refused: told at once over the reason, opened again it is asked again', SHARE, async (it) => {
    await it.context.route('**/api/groups/garden/invites/share', (route) => {
      it.at.asked.push('first');
      return route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: 'not allowed' }) });
    });
    await MEMBERSHIP['share a private group'].go(it);
    await within(() => tells(it), 'link not made not allowed', 'what is told', 2000);
    same(it.at.asked.length, 1, 'what was sent');
    await shares(it);
  }],
  ['share a private group: a web page in place of the link and none made: told after a look at the invites, opened again it is there', SHARE, async (it) => {
    await it.context.route('**/api/groups/garden/invites/share', (route) => {
      it.at.asked.push('first');
      return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>log in</title>' });
    });
    await MEMBERSHIP['share a private group'].go(it);
    await within(() => tells(it), 'link not made could not reach the server', 'what is told', 2000);
    same(it.at.asked.length, 1, 'what was sent');
    await shares(it);
  }]
);
const turnsBack = async (it, phone, first, second) => {
  await it.fromList(false);
  await chatPress(it, first, 'answer');
  if (first.holds) {
    await it.page.locator(`${first.holds}:enabled`).waitFor({ timeout: 13000 });
    await it.press(first.holds);
  }
  await it.leaves(true);
  if (!phone) await it.press('a[href="/groups"]:visible');
  await it.manage(false);
  await it.page.evaluate((ms) => (window.givenUpMs = ms), GIVEN_UP_MS);
  await second.go(it);
  await within(async () => it.at.asked.length, 2, 'what was sent');
  await it.page.locator(second.shows).first().waitFor({ state: 'attached', timeout: PATIENT_MS });
};
for (const [what, first, second, asked, waits] of [
  ['leave, then join', 'leave', 'join', ['POST leave', 'POST join'], 20000],
  ['cancel an ask, then ask again', 'cancel an ask to join', 'ask to join a private group', ['DELETE join-requests/mine', 'POST join'], 9000]
])
  ENDLESS.push([`${what}, the first still out: no answer and both done: the page shows the last one and nothing is told`, { crowd: MEMBERSHIP[first].crowd ?? 'public', waits, set: MEMBERSHIP[first].set, path: '/groups/garden', ready: '#group-room' }, async (it, phone) => {
    const since = Date.now();
    await turnsBack(it, phone, MEMBERSHIP[first], MEMBERSHIP[second]);
    await wait(Math.max(0, since + waits + 4000 - Date.now()));
    same([await tells(it), await it.notices(), it.at.asked, MEMBERSHIP[second].stored(it.at), await it.page.locator(MEMBERSHIP[second].shows).count() > 0], ['', 0, asked, true, true], 'what is told, sent, stored and shown');
  }]);
ENDLESS.push(['share a private group, closed before the wait is over: no answer and not made: nothing is told, opened again it is asked again', SHARE, async (it) => {
  await chatPress(it, MEMBERSHIP['share a private group'], 'request');
  await it.press('#group-share-dialog-close');
  await it.gone('group-share-dialog');
  await wait(GIVEN_UP_MS + 1500);
  same([await tells(it), await it.notices(), it.at.asked.length], ['', 0, 1], 'what is told and sent with the window closed');
  await sharesAgain(it);
}]);
const IN_MUSIC = { ...FROM_LINE, path: '/groups/garden/music', ready: '#group-room' };
const RENAME = FROM_CHAT['rename a channel'];
const editShut = (it) => it.page.locator('#channel-edit').waitFor({ state: 'hidden', timeout: 14000 });
const lands = async (it) => {
  Object.assign(it.at.room.channels[1], { name: 'songs' });
  it.at.news('channel_renamed', { channel: 'music', name: 'songs', uid: 'u2' });
};
ENDLESS.push(
  ['rename the open channel: no answer and done: the page goes along to the new name', IN_MUSIC, async (it) => {
    await chatPress(it, RENAME, 'answer');
    it.at.room.channels[1].cooldown = 30;
    await editShut(it);
    await within(() => it.path(), '/groups/garden/songs', 'the address');
    await within(() => it.page.locator('#group-channels [aria-current=page]').first().evaluate((one) => one.textContent), '#songs', 'the open channel in the list');
    if (!(await it.page.locator('#group-channels').isVisible())) await drawer(it);
    await it.page.locator('#group-channels li', { hasText: '#songs' }).locator('[data-cooldown="30"]').waitFor();
    same([await tells(it), it.at.asked.length], ['', 1], 'what is told and sent');
  }],
  ['rename the open channel: no answer and told, then it lands late: the page goes along, a second save goes to the new name', IN_MUSIC, async (it) => {
    await chatPress(it, RENAME, 'request');
    await it.keys('Enter');
    await within(() => tells(it), 'not saved no answer', 'what is told', 14000);
    same(it.at.asked, ['PUT channels/music'], 'what was sent');
    await lands(it);
    await within(() => it.path(), '/groups/garden/songs', 'the address');
    it.at.loses = 'answer';
    await it.press('#channel-edit-status-ok');
    await wait(NEXT_TAP_MS);
    await it.press('#channel-edit-submit');
    await editShut(it);
    same(it.at.asked, ['PUT channels/music', 'PUT channels/songs'], 'what was sent at last');
  }],
  ['rename a channel: no answer and not done, its window closed and the group left for home: told once, with the name of the group', FROM_LINE, async (it) => {
    await it.fromList(false);
    await chatPress(it, RENAME, 'request');
    await it.keys('Escape');
    await editShut(it);
    await it.leaves(true);
    await it.goes('home');
    await within(() => tells(it), 'garden · #music name not saved no answer', 'what is told', 14000);
    same([await it.notices(), it.at.asked.length], [1, 1], 'how many notices and requests');
  }]
);
const inWindow = (it) =>
  it.page.evaluate(() => {
    const box = document.querySelector('dialog#channel-edit-status');
    return box && { title: box.querySelector('h2').innerText.trim(), reason: document.getElementById('channel-edit-status-message')?.innerText.trim(), colon: box.innerText.includes(':') };
  });
ENDLESS.push(['a channel deleted and made again under its name while its window is open: save sends nothing and says so, title over reason', FROM_LINE, async (it) => {
  const { room, news } = it.at;
  it.at.loses = 'answer';
  await editMusic(it);
  await it.page.locator('#channel-edit-about').fill('the best bits');
  const [old] = room.channels.splice(1, 1);
  news('unchannel', { channel: 'music', uid: 'u2' });
  await it.page.locator('#channel-edit-music').waitFor({ state: 'detached' });
  const other = { ...old, uid: 'u9', made_by: 'pal1' };
  room.channels.push(other);
  news('channel', { channel: { ...other, kind: 'text', user_limit: 0, home: false } });
  await it.page.locator('#channel-edit-music').waitFor({ state: 'attached' });
  for (const nth of ['first', 'second']) {
    await wait(NEXT_TAP_MS);
    await it.press('#channel-edit-submit');
    await within(async () => it.at.asked.length > 0 || (await it.page.locator('#channel-edit-status').isVisible()), true, 'something after the press');
    same([it.at.asked, other.about], [[], ''], `what the ${nth} press sent, and the about of the other channel`);
    same(await inWindow(it), { title: 'not saved', reason: 'no such channel', colon: false }, `what the window says after the ${nth} press`);
    await wait(NEXT_TAP_MS);
    await it.press('#channel-edit-status-ok');
    await it.gone('channel-edit-status');
  }
  same([it.at.sent, other.name], [[], 'music'], 'any other save, and the name of the other channel');
  same([await it.page.locator('#channel-edit[open]').count(), await it.page.locator('#channel-edit-about').inputValue()], [1, 'the best bits'], 'the window and its words');
}]);
const seersOf = ({ roles }) => roles.filter(({ channels }) => channels.length).map(({ id }) => id).join();
const words = (what, old) => {
  const [tab, id, , row] = FIELDS[what];
  return { into: (it) => it.into(tab, id, row), put: (it, value) => (value ? it.write(id, value) : it.page.locator(`#${id}`).fill('')), values: [old, 'one', 'three'], now: STORED[what] };
};
const musicPart = (values, put, now) => ({ into: FORMS.channel.into, put, values, now, save: '#channel-save', enter: '#channel-name' });
const KEYS_SAVE = {
  'channel name': musicPart(['music', 'one', 'three'], (it, value) => it.write('channel-name', value), (room) => room.channels[1].name),
  'channel cooldown': musicPart([0, 30, 60], (it, value) => it.press(`#channel-cooldown-${value}`), (room) => room.channels[1].cooldown),
  'channel visibility': musicPart(['', 'r1', 'r1,r2'], async (it, value) => {
    await it.press('#channel-seers-everyone');
    for (const id of value.split(',').filter(Boolean)) await it.press(`#channel-role-${id}`);
  }, seersOf),
  about: words('about', 'a place to talk'),
  'tab title': words('tab title', ''),
  'owner role': words('owner role', 'owner'),
  'role name': words('role name', 'helpers'),
  color: { into: (it) => it.press('#manage-tab-about'), put: (it, value) => it.press(`[data-swatch="${value}"]`), values: ['#3fb950', '#f85149', '#f2cc60'], now: (room) => room.color }
};
const saveWith = {
  'the keys': (it) => pressSave(it.page),
  enter: (it, { enter }) => it.page.locator(enter).press('Enter'),
  'the button': (it, { save }) => it.press(save)
};
const FIRST_SAVE = { 'on its way': false, 'stored and not answered': true };
const KEYS_ROWS = [];
for (const [what, part] of Object.entries(KEYS_SAVE)) {
  const { into, put, values, now } = part;
  const [old, one, other] = values;
  const row = (name, how, seq, begins, ends) =>
    KEYS_ROWS.push([`${what}: ${name}, saved with ${how}: the last press is stored`, {}, async (it) => {
      await begins?.(it);
      await into(it);
      for (const [i, value] of seq.entries()) {
        await put(it, value);
        await saveWith[how](it, part);
        if (i === 0) await within(() => it.at.sent.length, 1, 'saves sent');
      }
      await ends(it);
      const last = seq.at(-1);
      same([now(it.at.room), it.at.sent.length, it.at.held.length], [last, last === one ? 1 : 2, 0], 'what is stored, how many saves and how many without an answer');
      await heard(it, null);
    }]);
  const answers = (n) => async (it) => {
    for (let i = 0; i < n; i += 1) {
      await it.out(1);
      await it.answer();
    }
  };
  for (const [held, newsFirst] of Object.entries(FIRST_SAVE))
    for (const how of part.save ? Object.keys(saveWith) : ['the keys']) {
      const begins = (it) => (it.at.newsFirst = newsFirst);
      row(`the old value again, the first save ${held}`, how, [one, old], begins, answers(2));
      row(`another value and the first one again, the first save ${held}`, how, [one, other, one], begins, answers(1));
    }
  if (part.save)
    row('the old value again, the first answer 4 seconds late', 'the keys', [one, old], (it) => it.at.slowly = 4000, async (it) => {
      await within(() => it.at.sent.length, 2, 'saves sent');
      await wait(400);
    });
}
const LATE = 'answered 4 seconds late';
const CLOSED = 'the form is closed and opened again';
const AGAIN = {
  [CLOSED]: (it, { cancel }) => it.press(cancel),
  'another tab is opened and this one again': (it) => it.press('#manage-tab-members'),
  'settings is closed and opened again': async (it) => {
    await it.press('#group-manage-close');
    await it.gone('group-manage');
    await it.settings();
  }
};
const CANCELS = { channel: '#channel-cancel', owner: '#owner-role-cancel', role: '#role-cancel' };
const AGAIN_ROWS = Object.entries(KEYS_SAVE).flatMap(([what, { into, put, values: [, one], now }]) => {
  const cancel = CANCELS[what.split(' ')[0]];
  return Object.entries(AGAIN).filter(([how]) => cancel || how !== CLOSED).flatMap(([how, goes]) =>
    [...Object.keys(FIRST_SAVE), LATE].filter((held) => how === CLOSED || held === 'on its way').map((held) => [`${what}: ${how} while its save is ${held}, the save keys on the untouched form send nothing`, {}, async (it) => {
      it.at.newsFirst = FIRST_SAVE[held] ?? false;
      it.at.slowly = held === LATE ? 4000 : 0;
      await into(it);
      await put(it, one);
      await pressSave(it.page);
      await within(() => it.at.sent.length, 1, 'saves sent');
      await goes(it, { cancel });
      await (what === 'channel name' && now(it.at.room) === one ? it.into('channels', 'channel-name', 'channel-open-one') : into(it));
      await pressSave(it.page);
      await wait(300);
      for (let i = 0; i < 2; i += 1) {
        it.at.held.splice(0).forEach((go) => go());
        await within(() => now(it.at.room), one, 'what is stored', 6000);
        await wait(400);
      }
      same([now(it.at.room), it.at.sent.length, it.at.held.length], [one, 1, 0], 'what is stored, how many saves and how many without an answer');
      await heard(it, null);
    }]));
});
const besides = (id) => `#${id} ~ * button, #${id} ~ button`;
const HANDS = {
  'owner role': ['#owner-role-save', '#owner-role-name'],
  'role name': ['#role-save', '#role-name'],
  'channel name': ['#channel-save', '#channel-name'],
  about: [besides('group-about'), '#group-about'],
  'tab title': [besides('group-tab-title'), '#group-tab-title'],
  color: ['#group-color-save']
};
const handsOf = ([save, enter]) => ({
  'the save keys': (it) => pressSave(it.page),
  'the button': async (it) => ((await it.page.locator(save).isDisabled()) ? undefined : it.press(save)),
  ...(enter && { enter: (it) => it.page.locator(enter).press('Enter') })
});
const savedAndOpenedAgain = async (it, what, typed) => {
  const { into, put } = KEYS_SAVE[what];
  await into(it);
  for (const value of typed) {
    await put(it, value);
    await pressSave(it.page);
  }
  await within(() => it.at.sent.length, 1, 'saves sent');
  await it.press(CANCELS[what.split(' ')[0]] ?? '#manage-tab-members');
  await into(it);
};
const bothAnswered = async (it) => {
  await it.answer();
  await it.out(1);
  await it.answer();
};
const UNTOUCHED = {
  'while a second save waits': [([, one, other]) => [one, other], bothAnswered, 2, null],
  'then the group is left': [([, one]) => [one], async (it) => {
    await it.leaves();
    await it.answer();
  }, 1, null],
  'then the save is refused': [([, one]) => [one], (it) => it.answer(), 1, /not allowed$/]
};
for (const [what, selectors] of Object.entries(HANDS))
  for (const [hand, acts] of Object.entries(handsOf(selectors))) {
    const { values, now, put } = KEYS_SAVE[what];
    const own = what === 'owner role';
    if (!own && hand === 'the save keys') continue;
    for (const [how, [typed, goes, sent, says]] of Object.entries(UNTOUCHED))
      for (const [held, newsFirst] of Object.entries(FIRST_SAVE).filter(([held]) => (own && !says) || held === 'on its way'))
        AGAIN_ROWS.push([`${what}: closed and opened again, ${hand} on the untouched form, ${how}, the first save ${held}: it ends as pressed`, {}, async (it) => {
          it.at.newsFirst = newsFirst;
          it.at.ends = says ? ['refused'] : [];
          await savedAndOpenedAgain(it, what, typed(values));
          await acts(it);
          await wait(200);
          await goes(it);
          await wait(400);
          same([now(it.at.room), it.at.sent.length, it.at.held.length], [says ? values[0] : typed(values).at(-1), sent, 0], 'what is stored, how many saves and how many without an answer');
          await heard(it, says);
        }]);
    if (own)
      for (const [held, newsFirst] of Object.entries(FIRST_SAVE))
        AGAIN_ROWS.push([`${what}: closed and opened again, the old name typed back, ${hand}, the first save ${held}: the old name is stored`, {}, async (it) => {
          it.at.newsFirst = newsFirst;
          await savedAndOpenedAgain(it, what, [values[1]]);
          await put(it, values[0]);
          await acts(it);
          await wait(200);
          await bothAnswered(it);
          await wait(400);
          same([now(it.at.room), it.at.sent.length, it.at.held.length], [values[0], 2, 0], 'what is stored, how many saves and how many without an answer');
          await heard(it, null);
        }]);
  }
const OWNER_HANDS = handsOf(HANDS['owner role']);
const ownerForm = (it, want) =>
  within(() => it.page.evaluate(() => {
    const save = document.getElementById('owner-role-save');
    return !save ? 'closed' : save.disabled ? 'open, its button off' : 'open, its button ready';
  }), want, 'the owner role form', 6000);
const SAVING = 'open, its button off';
const READY = 'open, its button ready';
const NOT_STORED = /not allowed$/;
const ownerNamed = (it, want) =>
  within(() => it.page.evaluate(() => [document.getElementById('owner-role-name')?.value, document.getElementById('role-title')?.innerText.trim()].join(' / ')), `${want} / ${want}`, 'the name in the field and in the heading', 4000);
const followRow = (name, size, run) => [false, true].forEach((phone) => AGAIN_ROWS.push([`owner role: ${name}`, size, run, phone]));
const pressedAgain = async (it, hand, typed = ['one'], goes = AGAIN[CLOSED]) => {
  const { into, put } = KEYS_SAVE['owner role'];
  await into(it);
  for (const value of typed) {
    await put(it, value);
    await pressSave(it.page);
  }
  await within(() => it.at.sent.length, 1, 'saves sent');
  await goes(it, { cancel: CANCELS.owner });
  await into(it);
  await OWNER_HANDS[hand](it);
  await ownerForm(it, SAVING);
  await wait(300);
  await ownerForm(it, SAVING);
  await ownerNamed(it, typed.at(-1));
};
const ownerEnds = async (it, form, stored, sent, says = null) => {
  await ownerForm(it, form);
  await wait(300);
  await ownerForm(it, form);
  same([it.at.room.owner_role, it.at.sent.length], [stored, sent], 'what is stored and how many saves');
  await heard(it, says);
};
for (const hand of Object.keys(OWNER_HANDS)) {
  const pressed = `${hand} on the untouched form while its save is`;
  for (const [held, newsFirst] of Object.entries(FIRST_SAVE))
    followRow(`${pressed} ${held}: open until it is stored, then closed`, {}, async (it) => {
      it.at.newsFirst = newsFirst;
      await pressedAgain(it, hand);
      await it.answer();
      await ownerEnds(it, 'closed', 'one', 1);
    });
  followRow(`${pressed} on its way and is refused: it stays open and says why`, {}, async (it) => {
    it.at.ends = ['refused'];
    await pressedAgain(it, hand);
    await it.answer();
    await ownerEnds(it, READY, 'owner', 1, NOT_STORED);
  });
  followRow(`${pressed} on its way and a second one waits: open until both are stored`, {}, async (it) => {
    await pressedAgain(it, hand, ['one', 'three']);
    await it.answer();
    await it.out(1);
    await ownerForm(it, SAVING);
    await it.answer();
    await ownerEnds(it, 'closed', 'three', 2);
  });
}
for (const [how, goes] of Object.entries(AGAIN).filter(([how]) => how !== CLOSED))
  for (const [end, form, stored, says] of [[null, 'closed', 'one', null], ['refused', READY, 'owner', NOT_STORED]])
    followRow(`${how}, the button on the untouched form, the save ${end ?? 'stored'}: ${end ? 'it stays open' : 'open until then'}`, {}, async (it) => {
      it.at.ends = [end];
      await pressedAgain(it, 'the button', ['one'], goes);
      await it.answer();
      await ownerEnds(it, form, stored, 1, says);
    });
for (const [heardOf, newsFirst, form, stored, says] of [['nobody knows of it', false, READY, 'owner', /no answer$/], ['the group shows it', true, 'closed', 'one', null]])
  followRow(`the button on the untouched form, its save gets no reply, ${heardOf}: ${says ? 'it stays open and says so' : 'it closes'}`, { waits: ROW_SAYS }, async (it) => {
    it.at.newsFirst = newsFirst;
    await pressedAgain(it, 'the button');
    await it.givesUp();
    await ownerEnds(it, form, stored, 1, says);
  });
followRow('a new name typed after the button on the untouched form: it is saved too', {}, async (it) => {
  await pressedAgain(it, 'the button');
  await it.write('owner-role-name', 'three');
  await ownerForm(it, READY);
  await OWNER_HANDS['the button'](it);
  await it.answer();
  await it.out(1);
  await ownerForm(it, READY);
  await it.answer();
  await ownerEnds(it, 'closed', 'three', 2);
});
followRow('cancel after the button on the untouched form, then opened again: it stays open', {}, async (it) => {
  const { into, put } = KEYS_SAVE['owner role'];
  await into(it);
  await put(it, 'one');
  await OWNER_HANDS['the button'](it);
  await it.out(1);
  await it.press(CANCELS.owner);
  await into(it);
  await OWNER_HANDS['the button'](it);
  await ownerForm(it, SAVING);
  await it.press(CANCELS.owner);
  await into(it);
  await ownerForm(it, READY);
  await it.answer();
  await ownerEnds(it, READY, 'one', 1);
});
followRow('another tab after the button on the untouched form: the save ends as pressed', {}, async (it) => {
  await pressedAgain(it, 'the button');
  await it.press('#manage-tab-members');
  await it.answer();
  await ownerEnds(it, 'closed', 'one', 1);
});
const namedRow = (name, typed, { ends = [], ...size }, run) =>
  followRow(`opened again, ${name}`, size, async (it, phone) => {
    it.at.ends = [...ends];
    await savedAndOpenedAgain(it, 'owner role', typed);
    await ownerNamed(it, typed.at(-1));
    await it.page.locator('#owner-role-name').focus();
    await it.page.locator('#owner-role-name').blur();
    await ownerNamed(it, typed.at(-1));
    await run(it, phone);
  });
namedRow('its save on its way: the field and the heading show the new name', ['one'], {}, async (it) => {
  await it.answer();
  await ownerEnds(it, READY, 'one', 1);
  await ownerNamed(it, 'one');
});
namedRow('one save on its way and one waiting: they show the last name', ['one', 'three'], {}, async (it) => {
  await it.answer();
  await it.out(1);
  await ownerNamed(it, 'three');
  await it.answer();
  await ownerEnds(it, READY, 'three', 2);
  await ownerNamed(it, 'three');
});
namedRow('its save refused: they keep the new name, and save sends it again', ['one'], { ends: ['refused'] }, async (it, phone) => {
  await it.answer();
  await ownerEnds(it, READY, 'owner', 1, NOT_STORED);
  await ownerNamed(it, 'one');
  if (phone) await it.press('#group-manage-error-ok');
  await OWNER_HANDS['the button'](it);
  await it.out(1);
  await it.answer();
  await ownerEnds(it, 'closed', 'one', 2);
});
namedRow('the first save stored and the second refused: they keep the second name', ['one', 'three'], { ends: [null, 'refused'] }, async (it) => {
  await it.answer();
  await it.out(1);
  await it.answer();
  await ownerEnds(it, READY, 'one', 2, NOT_STORED);
  await ownerNamed(it, 'three');
});
namedRow('its save gets no reply: they keep the new name', ['one'], { waits: ROW_SAYS }, async (it) => {
  await it.givesUp();
  await heard(it, /no answer$/, 6000);
  await ownerEnds(it, READY, 'owner', 1, /no answer$/);
  await ownerNamed(it, 'one');
});
namedRow('its save lost to another manager: they show the name that is stored', ['one'], { ends: ['left'] }, async (it) => {
  await it.answer();
  await ownerEnds(it, READY, 'owner', 1, /changed somewhere else$/);
  await ownerNamed(it, 'owner');
});
const PICKED = {
  about: () => document.getElementById('group-about')?.value,
  'tab title': () => document.getElementById('group-tab-title')?.value,
  color: () => document.querySelector('[data-swatch][aria-pressed="true"]')?.dataset.swatch
};
const cardAndField = () => [document.querySelector('#group-share-preview [data-share=about]')?.textContent ?? '', document.getElementById('group-about')?.value ?? null].join(' / ');
const cardShows = async (it, value) => {
  const read = () => it.page.evaluate(cardAndField);
  await within(read, `${value.trim()} / ${value}`, 'the about on the share card and in the field', 4000);
};
const cardRow = (name, how, run) =>
  [false, true].forEach((phone) =>
    AGAIN_ROWS.push([`share card: ${name}`, how.waits ? { waits: how.waits } : {}, async (it) => {
      it.at.ends = [...(how.ends ?? [])];
      await it.into('about', ABOUT);
      await cardShows(it, 'a place to talk');
      await run(it);
    }, phone])
  );
const cardSaved = async (it, value) => {
  await KEYS_SAVE.about.put(it, value);
  await cardShows(it, value);
  await pressSave(it.page);
  await it.out(1);
  await cardShows(it, value);
};
cardRow('it shows the about that is typed and not saved', {}, async (it) => {
  await it.type(ABOUT, ' two');
  await cardShows(it, 'a place to talk two');
  await KEYS_SAVE.about.put(it, '');
  await cardShows(it, '');
  same(it.at.sent.length, 0, 'how many saves');
  await it.press('#manage-tab-members');
  await it.into('about', ABOUT);
  await cardShows(it, 'a place to talk');
});
cardRow('it shows the about on its way, also opened again, and the stored one', {}, async (it) => {
  await cardSaved(it, 'one');
  await it.press('#manage-tab-members');
  await it.into('about', ABOUT);
  await cardShows(it, 'one');
  await it.answer();
  await within(() => it.at.room.about, 'one', 'what is stored');
  await wait(300);
  await cardShows(it, 'one');
});
cardRow('it shows the last about of two saves on their way', {}, async (it) => {
  await cardSaved(it, 'one');
  await KEYS_SAVE.about.put(it, 'two');
  await pressSave(it.page);
  await cardShows(it, 'two');
  await it.answer();
  await it.out(1);
  await wait(300);
  await cardShows(it, 'two');
  await it.answer();
  await wait(300);
  await cardShows(it, 'two');
});
cardRow('it keeps the about of a refused save', { ends: ['refused'] }, async (it) => {
  await cardSaved(it, 'one');
  await it.answer();
  await heard(it, NOT_STORED);
  await cardShows(it, 'one');
  same(it.at.room.about, 'a place to talk', 'what is stored');
});
cardRow('it keeps the about of a save without a reply', { waits: GIVEN_UP_MS }, async (it) => {
  await cardSaved(it, 'one');
  await heard(it, /no answer$/, 6000);
  await cardShows(it, 'one');
});
cardRow('it shows the stored about when the save of another manager won', { ends: ['left'] }, async (it) => {
  await cardSaved(it, 'one');
  await it.answer();
  await heard(it, /changed somewhere else$/);
  await cardShows(it, 'a place to talk');
});
for (const [what, read] of Object.entries(PICKED)) {
  const { into, put, values: [old, one, other], now } = KEYS_SAVE[what];
  const button = handsOf(HANDS[what])['the button'];
  const shows = (it, want) => within(() => it.page.evaluate(read), want, 'the value in the form', 4000);
  const ends = async (it, value, stored, sent, says = null) => {
    await within(() => it.at.held.length, 0, 'saves without an answer');
    await wait(300);
    same([now(it.at.room), it.at.sent.length], [stored, sent], 'what is stored and how many saves');
    await heard(it, says);
    await shows(it, value);
  };
  const noticed = async (it) => {
    const ok = '#group-manage-error-ok, #group-manage-notice-ok';
    if (await it.page.locator(ok).isVisible()) await it.press(ok);
  };
  const takenRow = (name, typed, { ends: how = [], newsFirst = false, ...size }, run) =>
    [false, true].forEach((phone) =>
      AGAIN_ROWS.push([`${what}: opened again, ${name}`, size, async (it) => {
        it.at.ends = [...how];
        it.at.newsFirst = newsFirst;
        await savedAndOpenedAgain(it, what, typed);
        await shows(it, typed.at(-1));
        await wait(300);
        await shows(it, typed.at(-1));
        await run(it);
      }, phone])
    );
  takenRow('its save on its way: it shows the new value', [one], {}, async (it) => {
    await it.answer();
    await ends(it, one, one, 1);
  });
  takenRow('one save on its way and one waiting: it shows the last value', [one, other], {}, async (it) => {
    await it.answer();
    await it.out(1);
    await shows(it, other);
    await it.answer();
    await ends(it, other, other, 2);
  });
  takenRow('its save refused: it keeps the new value, and save sends it again', [one], { ends: ['refused'] }, async (it) => {
    await it.answer();
    await ends(it, one, old, 1, NOT_STORED);
    await noticed(it);
    await button(it);
    await it.out(1);
    await it.answer();
    await ends(it, one, one, 2);
  });
  takenRow('the first save stored and the second refused: it keeps the second value', [one, other], { ends: [null, 'refused'] }, async (it) => {
    await it.answer();
    await it.out(1);
    await it.answer();
    await ends(it, other, one, 2, NOT_STORED);
  });
  takenRow('its save gets no reply: it keeps the new value', [one], { waits: ROW_SAYS }, async (it) => {
    await it.givesUp();
    await heard(it, /no answer$/, 6000);
    same([now(it.at.room), it.at.sent.length], [old, 1], 'what is stored and how many saves');
    await shows(it, one);
  });
  takenRow('its save lost to another manager: it shows the value that is stored', [one], { ends: ['left'] }, async (it) => {
    await it.answer();
    await ends(it, old, old, 1, /changed somewhere else$/);
  });
  for (const [how, goes, back] of [
    ['another tab is opened', AGAIN['another tab is opened and this one again'], into],
    ['settings is closed', AGAIN['settings is closed and opened again'], into],
    ['the group is left', (it) => it.leaves(), null]
  ])
    takenRow(`its save refused, then ${how}: the kept value is not sent`, [one], { ends: ['refused'] }, async (it) => {
      await it.answer();
      await ends(it, one, old, 1, NOT_STORED);
      await noticed(it);
      await goes(it, {});
      await back?.(it);
      await wait(700);
      same([now(it.at.room), it.at.sent.length, it.at.held.length], [old, 1, 0], 'what is stored, how many saves and how many without an answer');
      if (back) await shows(it, old);
    });
  for (const [held, newsFirst] of Object.entries(FIRST_SAVE))
    takenRow(`the old value put back and saved, the first save ${held}: the old value is stored`, [one], { newsFirst }, async (it) => {
      await put(it, old);
      await button(it);
      await it.answer();
      await it.out(1);
      await it.answer();
      await ends(it, old, old, 2);
    });
  takenRow('the old value put back and saved, that save refused: it keeps the old value, and save sends it again', [one], { ends: [null, 'refused'] }, async (it) => {
    await put(it, old);
    await button(it);
    await it.answer();
    await it.out(1);
    await it.answer();
    await ends(it, old, one, 2, NOT_STORED);
    await noticed(it);
    await button(it);
    await it.out(1);
    await it.answer();
    await ends(it, old, old, 3);
  });
  for (const [when, late] of [['while the first save is out', false], ['after the first save got no reply', true]])
    takenRow(`the old value put back and saved ${when}, no reply to the first: it is sent too`, [one], { waits: ROW_SAYS }, async (it) => {
      if (late) await it.givesUp();
      if (late) await heard(it, /no answer$/, 6000);
      if (late) await noticed(it);
      await put(it, old);
      same(it.at.sent.length, 1, 'saves sent before the old value');
      await (late ? pressSave(it.page) : button(it));
      if (!late) await it.givesUp();
      await within(() => it.at.sent.length, 2, 'saves sent', 6000);
      await it.answer();
      await it.answer();
      await ends(it, old, old, 2);
    });
  takenRow('one save on its way and the old value waiting, that one refused: it keeps the old value, and save sends it again', [one, old], { ends: [null, 'refused'] }, async (it) => {
    await it.answer();
    await it.out(1);
    await it.answer();
    await ends(it, old, one, 2, NOT_STORED);
    await noticed(it);
    await button(it);
    await it.out(1);
    await it.answer();
    await ends(it, old, old, 3);
  });
  takenRow('and once more, the old value put back and saved, that save refused: it keeps the old value', [one], { ends: [null, 'refused'] }, async (it) => {
    await it.press('#manage-tab-members');
    await into(it);
    await shows(it, one);
    await put(it, old);
    await (HANDS[what][1] ? it.page.locator(HANDS[what][1]).press('Enter') : button(it));
    await it.answer();
    await it.out(1);
    await it.answer();
    await ends(it, old, one, 2, NOT_STORED);
  });
  takenRow('the old value put back, saved after the answer: the old value is stored', [one], {}, async (it) => {
    await put(it, old);
    await it.answer();
    await within(() => now(it.at.room), one, 'what is stored');
    await wait(300);
    await shows(it, old);
    await button(it);
    await it.out(1);
    await it.answer();
    await ends(it, old, old, 2);
  });
}
const typedBackRow = (name, { goes = AGAIN[CLOSED], ends = [], ...size }, run) =>
  followRow(`opened again, the old name typed back, ${name}`, size, async (it, phone) => {
    it.at.ends = [...ends];
    const { into, put } = KEYS_SAVE['owner role'];
    await into(it);
    await put(it, 'one');
    await pressSave(it.page);
    await it.out(1);
    await goes(it, { cancel: CANCELS.owner });
    await into(it);
    await put(it, 'owner');
    await run(it, phone);
  });
const keptAndSent = (hand) => async (it) => {
  await it.press('#role-title');
  await it.answer();
  await ownerEnds(it, READY, 'one', 1);
  await ownerNamed(it, 'owner');
  await OWNER_HANDS[hand](it);
  await it.out(1);
  await it.answer();
  await ownerEnds(it, hand === 'the save keys' ? READY : 'closed', 'owner', 2);
};
for (const hand of Object.keys(OWNER_HANDS)) typedBackRow(`the field left, its save stored: the old name stays, and ${hand} sends it`, {}, keptAndSent(hand));
for (const [how, goes] of Object.entries(AGAIN).filter(([how]) => how !== CLOSED)) typedBackRow(`${how}, the field left, its save stored: the old name stays, and the button sends it`, { goes }, keptAndSent('the button'));
typedBackRow('another tab before that, saved and refused: the old name stays, and save sends it again', { goes: AGAIN['another tab is opened and this one again'], ends: [null, 'refused'] }, async (it, phone) => {
  await pressSave(it.page);
  await it.press('#role-title');
  await it.answer();
  await it.out(1);
  await it.answer();
  await ownerEnds(it, READY, 'one', 2, NOT_STORED);
  await ownerNamed(it, 'owner');
  if (phone) await it.press('#group-manage-error-ok');
  await OWNER_HANDS['the button'](it);
  await it.out(1);
  await it.answer();
  await ownerEnds(it, 'closed', 'owner', 3);
});
typedBackRow('another tab before that, saved, no reply to the first save: the old name is sent too', { goes: AGAIN['another tab is opened and this one again'], waits: ROW_SAYS }, async (it) => {
  await pressSave(it.page);
  same(it.at.sent.length, 1, 'saves sent while the first is out');
  await it.givesUp();
  await within(() => it.at.sent.length, 2, 'saves sent', 6000);
  await it.answer();
  await it.answer();
  await ownerEnds(it, READY, 'owner', 2);
});
for (const hand of ['the button', 'enter'])
  followRow(`${hand} on the untouched form and no save is out: it closes at once and sends nothing`, {}, async (it) => {
    await KEYS_SAVE['owner role'].into(it);
    await OWNER_HANDS[hand](it);
    await ownerEnds(it, 'closed', 'owner', 0);
  });
const WIDE = [
  ...KEYS_ROWS,
  ...AGAIN_ROWS,
  ...BEHIND.map(([name, phone, run]) => [name, {}, run, phone]),
  ...[1280, 768].flatMap((width) => [100, 125].flatMap((text) => Object.entries(PLACES).map(([name, run]) => [`${width} wide, text ${text}, scrolled to ${name}`, { width, text }, run]))),
  ...Object.entries(ONCE).map(([name, run]) => [`scrolled, ${name}`, {}, run]),
  ...Object.entries(PRESSES).flatMap(([name, press]) => [false, true].map((phone) => [`refused out of sight, ${name}: the notice says what was not done`, { height: press[1] === 'roles' ? 240 : 330, members: MEMBERS }, pressed(press), phone])),
  ...MENU_ROWS
];

const rowInk = (row) => row.querySelector('[style*="background-color"]').style.backgroundColor;
const wordsIn = (row) => row.textContent.trim();
const TWO = {
  'role name': ['roles', 'role-name', 'role-row-r1', '#role-save', ['PATCH /garden/roles/r1', { color: '#3fb950' }], '#role-row-r1', rowInk, 'rgb(63, 185, 80)', '#role-cancel', '#role-color', (field) => field.value, '#3fb950'],
  about: ['about', 'group-about', null, '#group-about ~ * button, #group-about ~ button', ['PUT /garden/about', { about: 'a place to talk' }], '#group-about', (field) => field.value, 'a place to talk'],
  'owner role': ['roles', 'owner-role-name', 'role-row-owner', '#owner-role-save', ['PUT /garden/owner-role', { name: 'boss' }], '#group-roles [data-owner]', wordsIn, 'boss', '#owner-role-cancel'],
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

const RESENT = [
  ...['add a channel', 'add a voice channel', 'delete a channel', 'add a role', 'delete a role', 'delete an emote', 'delete the group', 'transfer the group', 'approve an ask', 'deny an ask', 'kick'].map((what) => [what, ASKS[what], '/groups/garden?manage']),
  ...['kick', 'add a channel'].map((what) => [`${what} outside settings`, FROM_CHAT[what], '/groups/garden'])
];
const COPIES = { chromium: [2], webkit: [1, 2] };
const cutOnce = async (it, one, loses) => {
  await wait(400);
  await pressOne(it, one, loses);
  await within(async () => it.at.asked.length > 0, true, 'whether it reached the server');
  await wait(1500);
  same([it.pressed.length, new Set(it.at.ids).size], [1, 1], 'how often the page sent it, and under how many ids');
  const wants = COPIES[it.context.browser().browserType().name()];
  if (!wants.includes(it.at.asked.length)) throw new Error(`how often it reached the server: ${it.at.asked.length}, not ${wants.join(' or ')}`);
};
WIDE.push(
  ...RESENT.map(([what, one, path]) => [
    `${what}: no answer and the line is cut after it was done: nothing is told`,
    { crowd: one.crowd ?? 'public', waits: 9000, cuts: true, set: one.set, path },
    async (it) => {
      await cutOnce(it, one, 'line');
      same([await tells(it), one.stored(it.at)], ['', true], 'what is told and stored');
    }
  ]),
  ...['kick', 'add a channel'].map((what) => [
    `${what}: no answer and the line is cut before somebody else does it: ${what === 'kick' ? 'the reason is told' : 'the name is taken'}`,
    { crowd: 'public', waits: 9000, cuts: true, path: '/groups/garden?manage' },
    async (it) => {
      await cutOnce(it, ASKS[what], 'line to another');
      const copied = it.at.asked.length > 1;
      await within(() => tells(it), copied ? (what === 'kick' ? 'they are not in the group' : 'name taken') : '', 'what is told');
    }
  ])
);

const NARROW = [['a phone', {}, true], ['a narrow window', { width: 390, height: 800 }]];
const focusOn = (it) => it.page.evaluate(() => document.activeElement.closest('dialog')?.id ?? document.activeElement.localName);
WIDE.push(
  ...[...NARROW, ['a computer', {}]].flatMap(([where, size, phone]) =>
    Object.entries({ 'the save keys': (it) => pressSave(it.page), 'its button': (it) => it.press('#group-badge-save') }).map(([how, saves]) => [`about and badge, the badge saved by ${how}: the save keys then save about on ${where}`, { ...size, crowd: 'public' }, async (it) => {
      await it.fromList();
      await it.into('about', ABOUT);
      await it.type(ABOUT, 'two');
      await it.write('group-badge', 'MOSS');
      await saves(it);
      await it.out(1);
      await it.answer();
      await it.until(() => it.page.locator('#group-badge').isDisabled(), true, 'the badge cannot be changed again');
      await pressSave(it.page);
      await it.out(1);
      await it.answer();
      await pressSave(it.page);
      await wait(SILENT_MS);
      same(it.at.sent, ['MOSS', 'a place to talktwo'], 'what was sent');
    }, phone])
  ),
  ...NARROW.map(([where, size, phone]) => [`about, a notice in front on ${where}: the save keys save nothing until it is closed`, { ...size, crowd: 'public' }, async (it) => {
    await it.fromList();
    await it.into('about', 'group-tab-title');
    it.at.ends = ['refused'];
    await it.type('group-tab-title', 'one');
    await it.keys('Enter');
    await it.out(1);
    await it.into('about', ABOUT);
    await it.type(ABOUT, 'two');
    await it.press('#group-manage h3:visible >> nth=0');
    await it.answer();
    await it.page.locator('dialog#group-manage-error:modal').waitFor();
    same(await focusOn(it), 'group-manage-error', 'the focus');
    await pressSave(it.page);
    await it.page.evaluate(() => document.activeElement.blur());
    same(await focusOn(it), 'body', 'the focus after it left the notice');
    await pressSave(it.page);
    await wait(SILENT_MS);
    same(it.at.sent, ['one'], 'what was sent behind the notice');
    await it.press('#group-manage-error-ok');
    await it.gone('group-manage-error');
    await pressSave(it.page);
    await it.out(2);
    same([...it.at.sent].sort(), ['a place to talktwo', 'one', 'one'], 'what was sent after the notice');
  }, phone])
);

const JOBS = Object.entries(CASES)
  .flatMap(([name, run]) => [true, false].map((phone) => [name, phone, run]))
  .concat(WIDE.map(([name, size, run, phone = false]) => [name, phone, run, size]))
  .concat(ENDLESS.flatMap(([name, size, run]) => [true, false].map((phone) => [name, phone, run, size])))
  .filter(([name]) => ONLY.test(name))
  .filter((_, i) => (i >> 1) % PARTS === PART - 1);
const placeOf = ([name, phone, , size = {}]) => `${phone ? 390 : (size.width ?? 1280)}: ${name}`;

(async () => {
  if (process.env.LIST) return console.log(JOBS.map(placeOf).join('\n'));
  let failed = 0;
  console.log(`${LANES} lanes, ${availableParallelism()} processors`);
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    try {
      const jobs = [...JOBS];
      if (!jobs.length) failed += 1;
      await Promise.all(
        Array.from({ length: LANES }, async () => {
          for (let job = jobs.shift(); job; job = jobs.shift()) {
            const [, phone, run, size = {}] = job;
            const at = `${engine}-${placeOf(job)}`;
            const start = Date.now();
            let it;
            let opened = 0;
            let why = '';
            try {
              it = await open(browser, phone, size);
              opened = Date.now() - start;
              await run(it, phone);
            } catch (e) {
              failed += 1;
              why = `: ${e.message.split('\n')[0]}`;
            } finally {
              await it?.context.close();
            }
            console.log(`${why ? 'FAIL' : 'PASS'}  ${at}${why}  ${Date.now() - start} ms, ${opened} to open`);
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
