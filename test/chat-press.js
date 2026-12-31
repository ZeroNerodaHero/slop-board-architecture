const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 4);
const LIMIT_MS = 20000;
const GIVEN_UP_MS = 2500;
const NEXT_TAP_MS = 550;
const MOST_OFF_PX = 1;
const START = 1700000000000;
const SAID = 60;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const same = (now, want, what) => {
  if (JSON.stringify(now) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(now)}, not ${JSON.stringify(want)}`);
};
const within = async (read, want, what, ms = 4000) => {
  const end = Date.now() + ms;
  let now = await read();
  while (JSON.stringify(now) !== JSON.stringify(want) && Date.now() < end) {
    await wait(30);
    now = await read();
  }
  same(now, want, what);
};

const PERMS = { appearance: true, roles: true, channels: true, kick: true, ban: true, emotes: true, filter: true };
const OWN = 'my own words';
const CARD = { url: 'https://example.org/roses', site: 'example', title: 'roses in june', description: 'how to keep them' };

function site(ownAt) {
  const at = { loses: null, looksFail: false, asked: [], looks: 0 };
  const held = new Promise((done) => (at.frees = done));
  const said = (n, more) => ({ id: `${START + n * 60000}-0`, from: n % 2 ? 'pal1' : 'pal2', text: `words number ${n}`, verified: true, oauth_verified: false, groups: [], avatar: null, at: START + n * 60000, images: [], channel: 'general', reactions: [], ...more });
  const lines = { general: Array.from({ length: SAID }, (_, i) => said(i + 1)), music: [1, 2, 3].map((n) => said(n, { text: `song number ${n}`, channel: 'music' })) };
  lines.general[ownAt - 1] = said(ownAt, { from: 'ann', text: OWN });
  lines.general[SAID - 3] = said(SAID - 2, { from: 'ann', text: `look ${CARD.url}`, embed: CARD });
  const channel = (name, uid, home = false) => ({ name, uid, home, can_delete: !home, can_edit: true, about: '', cooldown: 0, hidden: false });
  const group = { name: 'garden', slug: 'garden', title: 'garden', tag: 100, badge: 'GR', color: '#3fb950', text_color: null, about: 'a place to talk', icon: null, banner: null, members: 3, mine: true, made_by: 'ann', created_at: 1, score: 1, muted: [], favorite: false, public: true, owner: true, channels: [channel('general', 'u1', true), channel('music', 'u2'), { ...channel('talk', 'u3'), kind: 'voice' }] };
  const person = (name, owner = false) => ({ name, owner, avatar: null, joined: START, roles: [], timeout: null });
  const room = { ...group, owner_role: 'owner', perms: PERMS, roles: [], holders: {}, roster: [person('ann', true), person('pal1'), person('pal2')], member_order: 'name', pins: {}, voice: {}, adult: false, adult_locked: false, tab_title: null };
  const own = lines.general[ownAt - 1].id;
  const change = (id, next) => (lines.general = lines.general.flatMap((line) => (line.id === id ? next(line) : [line])));
  const pins = (list) => (room.pins = list.length ? { general: list } : {});
  const DOES = [
    [/^DELETE channels\/general\/messages\/([\d-]+)$/, (id) => change(id, () => [])],
    [/^POST channels\/general\/messages\/([\d-]+)\/embed\/hide$/, (id) => change(id, (line) => [{ ...line, embed: null }])],
    [/^POST channels\/general\/pins\/([\d-]+)$/, (id) => pins([id])],
    [/^DELETE channels\/general\/pins\/([\d-]+)$/, () => pins([])],
    [/^PUT channels\/music\/mute$/, () => (room.muted = ['music'])],
    [/^DELETE channels\/music\/mute$/, () => (room.muted = [])],
    [/^POST favorite$/, () => (room.favorite = true)],
    [/^DELETE favorite$/, () => (room.favorite = false)],
    [/^POST voice\/talk\/join$/, () => undefined]
  ];
  const listed = () => ({ ...group, muted: room.muted, favorite: room.favorite });
  const answers = {
    '/api/me': () => ({ id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true }),
    '/api/config/turnstile': () => ({ enabled: false, siteKey: null }),
    '/api/groups': () => [listed()],
    '/api/explore': () => ({ yours: [listed()], discover: [] }),
    '/api/groups/garden': () => room,
    '/api/groups/garden/messages': () => lines,
    '/api/groups/garden/join-requests': () => [],
    '/api/groups/garden/channels/general/pins': () => ({ pins: [] }),
    '/api/notifications': () => ({ settings: {}, items: [] }),
    '/api/anon-requests': () => ({ requests: [] }),
    '/api/news': () => ({ posts: [] }),
    '/api/feed': () => ({ posts: [] }),
    '/api/boards': () => ({ boards: [], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: 1 }),
    '/api/following': () => [],
    '/api/dms': () => []
  };
  at.respond = async (method, path, query) => {
    const asks = `${method} ${path.replace('/api/groups/garden/', '')}`;
    const does = DOES.find(([ask]) => ask.test(asks));
    if (does) {
      at.asked.push(asks);
      if (at.loses === 'refused') return [403, { error: 'not allowed' }];
      if (at.loses !== 'request') does[1](does[0].exec(asks)[1]);
      if (at.loses === 'held') return held.then(() => [200, { url: '/voice', grant: 'a'.repeat(64), ttl: 30 }]);
      return at.loses ? new Promise(() => undefined) : [200, {}];
    }
    const around = /^\/chat\/garden\/general\/around\/([\d-]+)$/.exec(path)?.[1];
    if (around || (path === '/api/groups/garden' && query.get('roster') === '1')) {
      at.looks += 1;
      if (at.looksFail) return null;
    }
    if (around) return lines.general.some(({ id }) => id === around) ? [200, { lines: lines.general }] : [404, { error: 'no such line' }];
    if (path.startsWith('/chat/')) return [200, { lines: [] }];
    return path in answers ? [200, answers[path]()] : [404, null];
  };
  return Object.assign(at, { room, lines, own });
}

async function open(browser, phone, ownAt) {
  const at = site(ownAt);
  const context = await browser.newContext({ ...(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 800 } }), serviceWorkers: 'block', reducedMotion: 'reduce', colorScheme: 'dark' });
  await context.addInitScript(
    ([limit, given]) => {
      delete window.SharedWorker;
      window.mics = 0;
      if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = () => ((window.mics += 1), Promise.reject(new DOMException('no', 'NotAllowedError')));
      const timeout = AbortSignal.timeout.bind(AbortSignal);
      AbortSignal.timeout = (ms) => timeout(ms === limit ? given : ms);
    },
    [LIMIT_MS, GIVEN_UP_MS]
  );
  await context.routeWebSocket(/.*/, (socket) => {
    socket.onMessage((raw) => {
      const { type, rev, topics = [] } = JSON.parse(raw);
      if (type === 'hello') socket.send(JSON.stringify({ type: 'ready', v: 1, beat: 20000 }));
      if (type === 'sub') socket.send(JSON.stringify({ type: 'subbed', rev, topics }));
    });
  });
  const { host } = new URL(BASE);
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    const answer = await at.respond(route.request().method(), pathname, searchParams);
    if (!answer) return route.abort('connectionreset').catch(() => undefined);
    return route.fulfill({ status: answer[0], contentType: 'application/json', body: JSON.stringify(answer[1]) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(`${BASE}/groups/garden`);
  await page.locator('#chat-lines [data-line-actions]').first().waitFor({ state: 'attached' });
  await page.getByText(`words number ${SAID}`, { exact: true }).waitFor();
  const press = async (selector) => {
    if (phone) await wait(NEXT_TAP_MS);
    await (phone ? page.locator(selector).tap() : page.locator(selector).click());
  };
  const onLine = (id, label) =>
    page.evaluate(([id, label]) => {
      const button = document.querySelector(`#chat-lines [data-id="${id}"] [data-line-actions] button[aria-label="${label}"]`);
      button?.click();
      return Boolean(button);
    }, [id, label]);
  const drawer = async (open) => {
    if (!phone || (await page.locator('#group-drawer').isVisible()) === open) return;
    if (open) await press('#group-drawer-open');
    else await page.keyboard.press('Escape');
    await wait(400);
  };
  return {
    at,
    context,
    page,
    press,
    onLine,
    drawer,
    goes: async (to) => {
      if (to === 'music') {
        await drawer(true);
        await press('#group-channel-music');
        await page.getByText('song number 3', { exact: true }).waitFor();
        return;
      }
      await drawer(false);
      if (phone) await page.evaluate(() => (history.pushState(history.state, '', '/'), window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }))));
      else await press('a[href="/"]:visible >> nth=0');
      await page.locator('#group-room').waitFor({ state: 'detached' });
    },
    tells: () => page.evaluate(() => [...document.querySelectorAll('dialog[open]')].map((box) => box.innerText.split('\n').map((line) => line.trim()).filter((line) => line && line !== 'ok').join(' ')).join(' | ')),
    flash: () => page.evaluate(() => document.getElementById('chat-status')?.innerText.trim() ?? '')
  };
}

const has = (selector) => (it) => it.page.evaluate((selector) => document.querySelectorAll(selector).length > 0, selector);
const pressed = (selector) => (it) => it.page.evaluate((selector) => document.querySelector(selector)?.getAttribute('aria-pressed') === 'true', selector);
const hasOwn = (it) => it.page.evaluate((words) => document.getElementById('chat-lines').innerText.includes(words), OWN);
const PRESSES = {
  delete: {
    go: async (it) => {
      const item = it.page.locator('[role=menuitem]').getByText('delete', { exact: true });
      for (let i = 0; i < 20 && !(await item.isVisible()); i += 1) {
        await it.onLine(it.at.own, 'more');
        await wait(300);
      }
      await item.click();
      await wait(NEXT_TAP_MS);
      await it.page.locator('[role=menuitem]').getByText('sure?', { exact: true }).click();
    },
    shows: async (it) => !(await hasOwn(it)),
    says: 'not deleted',
    away: 'garden · message not deleted',
    to: 'music',
    stored: ({ lines, own }) => !lines.general.some(({ id }) => id === own)
  },
  'hide a preview': {
    go: (it) => it.page.evaluate(() => document.querySelector('[data-embed-hide]').click()),
    shows: async (it) => !(await has('[data-embed-hide]')(it)),
    says: 'not hidden',
    away: 'garden · link preview not hidden',
    to: 'home',
    stored: ({ lines }) => !lines.general.some(({ embed }) => embed)
  },
  pin: {
    go: async (it) => same(await it.onLine(it.at.own, 'pin'), true, 'the pin button'),
    shows: has('[data-pinned-mark]'),
    says: 'not pinned',
    away: 'garden · message not pinned',
    to: 'home',
    stored: ({ room, own }) => room.pins.general?.[0] === own
  },
  mute: {
    go: async (it) => {
      await it.drawer(true);
      await it.page.locator('#channel-mute-music').hover();
      await it.press('#channel-mute-music');
    },
    shows: pressed('#channel-mute-music'),
    says: 'not muted',
    away: 'garden · #music not muted',
    to: 'home',
    stored: ({ room }) => room.muted.includes('music')
  },
  star: {
    go: async (it) => {
      await it.drawer(true);
      await it.press('#group-favorite');
    },
    shows: pressed('#group-favorite'),
    says: 'not favorited',
    away: 'garden · not favorited',
    to: 'home',
    stored: ({ room }) => room.favorite
  }
};

const LONG = GIVEN_UP_MS + 6000;
const joining = (it) => it.page.evaluate(() => document.getElementById('group-voice-pending')?.dataset.pending ?? null);
const joins = async (it) => {
  await it.drawer(true);
  await it.press('#group-voice-talk');
  await it.press('#voice-room-join');
  await it.drawer(true);
  await within(() => joining(it), 'joining', 'the seat', 3000);
};
const settled = async (it, asked, looks) => {
  await wait(1200);
  same([it.at.asked.length, it.at.looks], [asked, looks], 'the requests and the looks');
};
const goes = async (it, one, loses) => {
  it.at.loses = loses;
  it.at.looks = 0;
  await one.go(it);
  await within(() => one.shows(it), true, 'shown at once', 1500);
};
const CASES = [];
for (const [what, one] of Object.entries(PRESSES))
  CASES.push(
    [`${what}: answered: one request, nothing told`, async (it) => {
      await goes(it, one, null);
      await settled(it, 1, 0);
      same([await one.shows(it), await it.tells(), await it.flash()], [true, '', ''], 'what is shown and told');
    }],
    [`${what}: no answer and not done: back as it was, told once`, async (it) => {
      await goes(it, one, 'request');
      await within(it.tells, `${one.says} no answer`, 'what is told', LONG);
      same([await one.shows(it), one.stored(it.at)], [false, false], 'what is shown and stored');
      await it.press('dialog[open] button:has-text("ok")');
      await settled(it, 1, 1);
      same(await it.tells(), '', 'what is told later');
    }],
    [`${what}: no answer but done: stays, nothing told`, async (it) => {
      await goes(it, one, 'answer');
      await within(() => it.at.looks, 1, 'looks', LONG);
      await settled(it, 1, 1);
      same([await one.shows(it), await it.tells(), await it.flash(), one.stored(it.at)], [true, '', '', true], 'what is shown, told and stored');
    }],
    [`${what}: no answer and not done, moved on: told once by name`, async (it) => {
      await goes(it, one, 'request');
      await it.goes(one.to);
      await within(it.tells, one.to === 'home' ? `${one.away} no answer` : `${one.says} no answer`, 'what is told', LONG);
      await settled(it, 1, 1);
    }]
  );
CASES.push(
  ['delete: neither the answer nor the look comes: never called deleted', async (it) => {
    it.at.looksFail = true;
    await goes(it, PRESSES.delete, 'answer');
    await within(it.tells, 'delete message no answer', 'what is told', LONG);
    same(await hasOwn(it), true, 'the message is there');
    await settled(it, 1, 1);
  }],
  ['delete: refused: told in the box, without a look', async (it) => {
    it.at.loses = 'refused';
    await PRESSES.delete.go(it);
    await within(it.flash, 'not deleted: not allowed', 'what the box says');
    same([await hasOwn(it), await it.tells(), it.at.looks], [true, '', 0], 'the message, a notice, looks');
  }],
  ['delete: no answer, the message comes back in its old place and nothing that is read moves', async (it) => {
    const { page, at } = it;
    const before = at.lines.general[at.lines.general.findIndex(({ id }) => id === at.own) - 1].id;
    await goes(it, PRESSES.delete, 'request');
    await wait(500);
    const { tops, order } = await page.evaluate(
      async ([own, before, most]) => {
        const row = (id) => document.querySelector(`#chat-lines [data-id="${id}"]`);
        const last = [...document.querySelectorAll('#chat-lines [data-id]')].at(-1);
        const tops = [];
        const kick = document.createElement('div');
        kick.style.cssText = 'position:fixed;left:-50px;top:0;width:1px;height:1px;visibility:hidden;pointer-events:none';
        let deep = kick;
        for (let i = 0; i < 120; i += 1) deep = deep.appendChild(document.createElement('div'));
        deep.style.cssText = 'width:1px;height:1px';
        document.body.appendChild(kick);
        let frame = 0;
        const first = new ResizeObserver(() => (deep.style.width = kick.style.width));
        const painted = new ResizeObserver(() => (tops[frame] = last.getBoundingClientRect().top));
        first.observe(kick);
        painted.observe(deep);
        const end = performance.now() + most;
        for (let back = 0; back < 30 && performance.now() < end; back += row(own) ? 1 : 0) {
          await new Promise(requestAnimationFrame);
          frame += 1;
          kick.style.width = frame % 2 ? '2px' : '1px';
        }
        await new Promise(requestAnimationFrame);
        first.disconnect();
        painted.disconnect();
        kick.remove();
        const ids = [...document.querySelectorAll('#chat-lines [data-id]')].map((one) => one.dataset.id);
        return { tops: tops.filter((top) => top !== undefined), order: ids.indexOf(own) - ids.indexOf(before) };
      },
      [at.own, before, LONG]
    );
    same(tops.length > 30, true, 'enough frames were read');
    const off = Math.max(...tops.map((top) => Math.abs(top - tops[0])));
    same([off <= MOST_OFF_PX, order], [true, 1], `the last line was at most ${off.toFixed(2)}px off, and the message is under the line before it`);
  }],
  ['voice: no answer: ends, asked once, told once', async (it) => {
    it.at.loses = 'request';
    await joins(it);
    await within(it.tells, "failed to join the voice server didn't answer. voice is unreachable: the join got no answer close retry", 'what is told', LONG);
    await settled(it, 1, 0);
    same(await it.page.evaluate(() => window.mics), 0, 'how often the mic was asked for');
  }],
  ['voice: left while joining, granted after that: stays out', async (it) => {
    it.at.loses = 'held';
    await joins(it);
    await it.press('#group-voice-leave');
    await within(() => joining(it), null, 'the seat');
    it.at.frees();
    await settled(it, 1, 0);
    same([await joining(it), await it.tells(), await it.page.evaluate(() => window.mics)], [null, '', 0], 'the seat, told, the mic');
  }],
  ['star: pressed twice quickly: the last press wins', async (it) => {
    await PRESSES.star.go(it);
    await it.press('#group-favorite');
    await within(() => PRESSES.star.shows(it), false, 'the star');
    await settled(it, 2, 0);
    same([await PRESSES.star.shows(it), it.at.room.favorite, await it.tells()], [false, false, ''], 'the star, stored, told');
  }]
);

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    try {
      const jobs = CASES.filter(([name]) => ONLY.test(name)).flatMap(([name, run]) => [true, false].map((phone) => [name, phone, run]));
      if (!jobs.length) failed += 1;
      await Promise.all(
        Array.from({ length: LANES }, async () => {
          for (let job = jobs.shift(); job; job = jobs.shift()) {
            const [name, phone, run] = job;
            const at = `${engine}-${phone ? 390 : 1280}`;
            let it;
            try {
              it = await open(browser, phone, SAID - 6);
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
