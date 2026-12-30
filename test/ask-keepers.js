const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const GIVEN_UP_MS = 2500;
const LATER_MS = 14000;
const NEXT_TAP_MS = 550;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const same = (now, want, what) => {
  if (JSON.stringify(now) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(now)}, not ${JSON.stringify(want)}`);
};
const NO_POWER = { appearance: false, roles: false, channels: false, kick: false, ban: false, emotes: false, filter: false };
const PLACES = {
  'the page of the group': { path: '/groups/moss', join: '#group-join', drawer: true },
  'the list of groups': { path: '/groups', join: '#featured-join' },
  'an invite link': { path: '/join/abc', join: '#join-go' }
};
const ENDS = {
  no: [403, { error: 'not allowed' }],
  broken: [500, { error: 'server trouble' }],
  cut: null
};

async function open(browser, phone, place, { open: isOpen = false, loses = 'request', waits = GIVEN_UP_MS } = {}) {
  const at = { asks: 0, filed: false };
  const channels = [{ name: 'general', uid: 'u1', home: true, about: '', cooldown: 0, hidden: false }];
  const group = { name: 'moss', slug: 'moss', title: 'green moss', tag: 7, badge: 'MO', color: '#3fb950', text_color: null, about: 'soft and green', icon: null, banner: null, members: 3, mine: false, owner: false, public: isOpen, made_by: 'pal1', created_at: 1, score: 1, channels, muted: [] };
  const room = () => ({ ...group, owner_role: 'owner', perms: NO_POWER, roles: [], favorite: false, tab_title: null, pins: {}, voice: {}, holders: {}, roster: [{ name: 'pal1', owner: true, avatar: null, joined: 1, roles: [], timeout: null }], roster_next: null, shield: null, join: isOpen ? null : { pending: at.filed } });
  const fern = () => ({ ...room(), name: 'fern', slug: 'fern', title: 'fern', tag: 8, badge: 'FE', public: true, join: null });
  const answers = {
    '/api/me': { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true },
    '/api/config/turnstile': { enabled: false, siteKey: null },
    '/api/groups': [],
    '/api/explore': { yours: [], discover: [{ ...group, public: true }] },
    '/api/groups/moss/messages': { general: [] },
    '/api/groups/fern/messages': { general: [] },
    '/api/groups/join/abc': { group: 'moss', title: 'green moss', icon: null, members: 3, auto_approve: false },
    '/api/notifications': { settings: {}, items: [] },
    '/api/anon-requests': { requests: [] },
    '/api/news': { posts: [] },
    '/api/feed': { posts: [] },
    '/api/boards': { boards: [], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: 1 },
    '/api/following': [],
    '/api/dms': []
  };
  at.loses = loses;
  const answerTo = async (method, path) => {
    if (/^\/api\/groups\/(moss|fern)\/ip-appeal$/.test(path)) {
      at.asks += 1;
      if (at.loses in ENDS) return ENDS[at.loses];
      at.filed = at.loses !== 'request';
      return at.loses ? new Promise(() => undefined) : [202, { pending: true }];
    }
    if (method === 'POST' && /\/join(\/abc)?$/.test(path)) await at.joinWaits;
    if (method === 'POST' && /\/join(\/abc)?$/.test(path)) return [403, { error: 'this network is banned here', code: 'ip_banned' }];
    if (path === '/api/groups/moss') return [200, room()];
    if (path === '/api/groups/fern') return [200, fern()];
    return path in answers ? [200, answers[path]] : [404, null];
  };
  const context = await browser.newContext({ ...(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 800 } }), serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript((ms) => {
    delete window.SharedWorker;
    const limit = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = (asked) => limit(asked === 20000 ? ms : asked);
  }, waits);
  await context.routeWebSocket(/.*/, () => undefined);
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.abort());
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const answer = await answerTo(route.request().method(), new URL(route.request().url()).pathname);
    if (!answer) return route.abort('connectionreset').catch(() => undefined);
    return route.fulfill({ status: answer[0], contentType: 'application/json', body: JSON.stringify(answer[1]) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const press = async (selector) => {
    await page.locator(selector).first().waitFor();
    await wait(NEXT_TAP_MS);
    await (phone ? page.locator(selector).first().tap() : page.locator(selector).first().click());
  };
  await page.goto(BASE + place.path);
  const pressesJoin = async () => {
    if (phone && place.drawer) await press('#group-drawer-open');
    await press(place.join);
  };
  const joins = async () => {
    await pressesJoin();
    await page.locator('#ip-banned[open]').waitFor();
  };
  await joins();
  const tells = () => page.evaluate(() => [...document.querySelectorAll('#ip-banned-error-dialog, #ip-banned-late-error')].map((box) => box.innerText.replace(/\bok\b\s*$/, '').replace(/\s+/g, ' ').trim()).join(' | '));
  return {
    at,
    context,
    page,
    press,
    pressesJoin,
    joins,
    shuts: async () => {
      await page.locator('#ip-banned-no:enabled').waitFor({ timeout: 13000 });
      await press('#ip-banned-no');
      await page.locator('#ip-banned').waitFor({ state: 'detached' });
    },
    goes: async (path) => {
      await page.evaluate((path) => {
        history.pushState(null, '', path);
        dispatchEvent(new PopStateEvent('popstate'));
      }, path);
      await page.waitForURL((url) => url.pathname === path);
    },
    tells,
    off: () => page.locator('#ip-banned-yes').isDisabled(),
    told: async (words, ms = 8000) => {
      const end = Date.now() + ms;
      while ((await tells()) !== words && Date.now() < end) await wait(50);
      same(await tells(), words, 'what is told');
    }
  };
}

const PRIVATE_LATE = (title) => `${title} · ask not sent no answer`;
const PUBLIC_LATE = (title) => `${title} · ask to keepers no answer you can ask again`;
const CASES = {};
for (const [where, place] of Object.entries(PLACES)) {
  CASES[`${where}, private: no answer and not filed: told as not sent, sent once, and it can be sent again`] = [place, {}, async (it) => {
    await it.press('#ip-banned-yes');
    await wait(400);
    same([it.at.asks, await it.off(), await it.tells()], [1, true, ''], 'while it waits');
    await it.told('not sent no answer');
    same(it.at.asks, 1, 'what was sent');
    await it.press('#ip-banned-error-dialog-ok');
    it.at.loses = '';
    await it.press('#ip-banned-yes');
    await it.page.locator('#ip-banned').waitFor({ state: 'detached' });
    same([it.at.asks, await it.tells()], [2, ''], 'after the second press');
  }];
  CASES[`${where}, private: no answer but filed: the window goes as after an answer`] = [place, { loses: 'answer' }, async (it) => {
    await it.press('#ip-banned-yes');
    await it.page.locator('#ip-banned').waitFor({ state: 'detached' });
    await wait(500);
    same([it.at.asks, await it.tells()], [1, ''], 'what was sent and told');
  }];
  CASES[`${where}, public: no answer: it says so and lets you press again`] = [place, { open: true, loses: 'answer' }, async (it) => {
    await it.press('#ip-banned-yes');
    await it.told('no answer you can ask again');
    await it.press('#ip-banned-error-dialog-ok');
    same([it.at.asks, await it.off()], [1, false], 'what was sent, and the button');
  }];
  const isOpen = place === PLACES['the list of groups'];
  CASES[`${where}, ${isOpen ? 'public' : 'private'}: closed before the wait was over, no answer: told once on the page you are on, with the name of the group`] = [place, { open: isOpen, waits: LATER_MS }, async (it) => {
    await it.press('#ip-banned-yes');
    await it.shuts();
    await it.goes('/');
    await it.page.locator('#group-room, #featured-group, #join-go').first().waitFor({ state: 'detached' });
    await it.told(isOpen ? PUBLIC_LATE('green moss') : PRIVATE_LATE('green moss'), LATER_MS);
    await it.press('#ip-banned-late-error-ok');
    await wait(500);
    same([it.at.asks, await it.tells()], [1, ''], 'what was sent, and told after ok');
  }];
}
for (const [end, words] of [['no', 'not sent not allowed'], ['broken', 'not sent server trouble'], ['cut', 'not sent could not reach the server']])
  CASES[`a server that says ${end}: told at once`] = [PLACES['an invite link'], { loses: end }, async (it) => {
    await it.press('#ip-banned-yes');
    await it.told(words, 2000);
    same(it.at.asks, 1, 'what was sent');
  }];

for (const [end, words] of [['no', 'not sent not allowed'], ['broken', 'server trouble you can ask again'], ['cut', 'could not reach the server you can ask again']])
  CASES[`a public group, a server that says ${end}: told at once, not sent only when it is known`] = [PLACES['an invite link'], { open: true, loses: end }, async (it) => {
    await it.press('#ip-banned-yes');
    await it.told(words, 2000);
    same(it.at.asks, 1, 'what was sent');
  }];
CASES['two groups, a private and a public one, both windows closed, no answer: told one after the other, each with its own name'] = [PLACES['the page of the group'], { waits: LATER_MS }, async (it) => {
  await it.press('#ip-banned-yes');
  await it.shuts();
  await it.goes('/groups/fern');
  await it.page.getByText('fern').first().waitFor({ state: 'attached' });
  await it.joins();
  await it.press('#ip-banned-yes');
  await it.shuts();
  await it.told(PRIVATE_LATE('green moss'), LATER_MS);
  await it.press('#ip-banned-late-error-ok');
  await it.told(PUBLIC_LATE('fern'), LATER_MS);
  await it.press('#ip-banned-late-error-ok');
  await wait(500);
  same([it.at.asks, await it.tells()], [2, ''], 'what was sent, and told after both');
}];
CASES['a late notice is up when the window of another group comes: it is told again after that window'] = [PLACES['the page of the group'], { waits: LATER_MS }, async (it) => {
  await it.press('#ip-banned-yes');
  await it.shuts();
  await it.goes('/groups/fern');
  await it.page.locator('#group-room').getByText('fern').first().waitFor({ state: 'attached' });
  let answer;
  it.at.joinWaits = new Promise((done) => (answer = done));
  await it.pressesJoin();
  await it.told(PRIVATE_LATE('green moss'), LATER_MS);
  answer();
  await it.page.locator('#ip-banned[open]').waitFor();
  same(await it.tells(), '', 'what is told under the window of the other group');
  await it.shuts();
  await it.told(PRIVATE_LATE('green moss'));
  await it.press('#ip-banned-late-error-ok');
  await wait(500);
  same([it.at.asks, await it.tells()], [1, ''], 'what was sent, and told after ok');
}];

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    try {
      const jobs = Object.entries(CASES).filter(([name]) => ONLY.test(name)).flatMap(([name, one]) => [true, false].map((phone) => [name, phone, one]));
      if (!jobs.length) failed += 1;
      await Promise.all(
        Array.from({ length: LANES }, async () => {
          for (let job = jobs.shift(); job; job = jobs.shift()) {
            const [name, phone, [place, how, run]] = job;
            const at = `${engine}-${phone ? 390 : 1280}`;
            let it;
            try {
              it = await open(browser, phone, place, how);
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
