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
const CANNOT_KNOW = 'no answer you can ask again';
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

async function open(browser, phone, place, { kind = 'encrypted', loses = 'request', waits = GIVEN_UP_MS, title = 'green moss' } = {}) {
  const at = { asks: 0, filed: false };
  const channels = [{ name: 'general', uid: 'u1', home: true, about: '', cooldown: 0, hidden: false }];
  const group = { name: 'moss', slug: 'moss', title, tag: 7, badge: 'MO', color: '#3fb950', text_color: null, about: 'soft and green', icon: null, banner: null, members: 3, mine: false, owner: false, public: kind === 'public', made_by: 'pal1', created_at: 1, score: 1, channels, muted: [] };
  const room = () => ({ ...group, owner_role: 'owner', perms: NO_POWER, roles: [], favorite: false, tab_title: null, pins: {}, voice: {}, holders: {}, roster: [{ name: 'pal1', owner: true, avatar: null, joined: 1, roles: [], timeout: null }], roster_next: null, shield: null, join: kind === 'encrypted' ? { pending: at.filed } : null });
  const fern = () => ({ ...room(), name: 'fern', slug: 'fern', title: 'fern', tag: 8, badge: 'FE', public: false, join: null });
  const answers = {
    '/api/me': { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true },
    '/api/config/turnstile': { enabled: false, siteKey: null },
    '/api/groups': [],
    '/api/explore': { yours: [], discover: [{ ...group, public: true }] },
    '/api/groups/moss/messages': { general: [] },
    '/api/groups/fern/messages': { general: [] },
    '/api/groups/join/abc': { group: 'moss', title, icon: null, members: 3, auto_approve: false },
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

const UNSENT_LATE = (title) => `${title} · ask not sent no answer`;
const UNKNOWN_LATE = (title) => `${title} · ask to keepers ${CANNOT_KNOW}`;
const UNKNOWN = {
  'the page of the group': [['public', 'answer', 'but filed'], ['private, not encrypted', 'answer', 'but filed'], ['private, not encrypted', 'request', 'and not filed']],
  'the list of groups': [['public', 'answer', 'but filed']]
};
const CASES = {};
for (const [where, place] of Object.entries(PLACES)) {
  CASES[`${where}, encrypted: no answer and not filed: told as not sent, sent once, and it can be sent again`] = [place, {}, async (it) => {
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
  CASES[`${where}, encrypted: no answer but filed: the window goes as after an answer`] = [place, { loses: 'answer' }, async (it) => {
    await it.press('#ip-banned-yes');
    await it.page.locator('#ip-banned').waitFor({ state: 'detached' });
    await wait(500);
    same([it.at.asks, await it.tells()], [1, ''], 'what was sent and told');
  }];
  for (const [kind, loses, filed] of UNKNOWN[where] ?? [])
    CASES[`${where}, ${kind}: no answer ${filed}: it says so, the window stays and lets you press again`] = [place, { kind, loses }, async (it) => {
      await it.press('#ip-banned-yes');
      await it.told(CANNOT_KNOW);
      await it.press('#ip-banned-error-dialog-ok');
      same([it.at.asks, it.at.filed, await it.off()], [1, loses === 'answer', false], 'what was sent and filed, and the button');
    }];
  const kind = place === PLACES['the list of groups'] ? 'public' : 'encrypted';
  CASES[`${where}, ${kind}: closed before the wait was over, no answer: told once on the page you are on, with the name of the group`] = [place, { kind, waits: LATER_MS }, async (it) => {
    await it.press('#ip-banned-yes');
    await it.shuts();
    await it.goes('/');
    await it.page.locator('#group-room, #featured-group, #join-go').first().waitFor({ state: 'detached' });
    await it.told(kind === 'public' ? UNKNOWN_LATE('green moss') : UNSENT_LATE('green moss'), LATER_MS);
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
  CASES[`a public group, a server that says ${end}: told at once, not sent only when it is known`] = [PLACES['the page of the group'], { kind: 'public', loses: end }, async (it) => {
    await it.press('#ip-banned-yes');
    await it.told(words, 2000);
    same(it.at.asks, 1, 'what was sent');
  }];
CASES['two groups, an encrypted one and a private one that is not, both windows closed, no answer: told one after the other, each with its own name'] = [PLACES['the page of the group'], { waits: LATER_MS }, async (it) => {
  await it.press('#ip-banned-yes');
  await it.shuts();
  await it.goes('/groups/fern');
  await it.page.getByText('fern').first().waitFor({ state: 'attached' });
  await it.joins();
  await it.press('#ip-banned-yes');
  await it.shuts();
  await it.told(UNSENT_LATE('green moss'), LATER_MS);
  await it.press('#ip-banned-late-error-ok');
  await it.told(UNKNOWN_LATE('fern'), LATER_MS);
  await it.press('#ip-banned-late-error-ok');
  await wait(500);
  same([it.at.asks, await it.tells()], [2, ''], 'what was sent, and told after both');
}];
CASES['a late notice is up when the window of another group comes: it is told again after that window'] = [PLACES['the page of the group'], { waits: LATER_MS }, async (it) => {
  await it.press('#ip-banned-yes');
  await it.shuts();
  await it.goes('/groups/fern');
  await it.page.getByText('fern').first().waitFor({ state: 'attached' });
  let answer;
  it.at.joinWaits = new Promise((done) => (answer = done));
  await it.pressesJoin();
  await it.told(UNSENT_LATE('green moss'), LATER_MS);
  answer();
  await it.page.locator('#ip-banned[open]').waitFor();
  same(await it.tells(), '', 'what is told under the window of the other group');
  await it.shuts();
  await it.told(UNSENT_LATE('green moss'));
  await it.press('#ip-banned-late-error-ok');
  await wait(500);
  same([it.at.asks, await it.tells()], [1, ''], 'what was sent, and told after ok');
}];

const LONG = 'm'.repeat(32);
for (const [what, title, says] of [['a long name in one word', LONG, 'the name breaks'], ['an ordinary name', 'green moss', 'one line on a computer, two on a phone']])
  CASES[`a late notice with ${what}: ${says}, the icon stands at the first line, nothing lies under the close button and nothing scrolls sideways`] = [PLACES['the page of the group'], { kind: 'public', waits: LATER_MS, title }, async (it, phone) => {
    await it.press('#ip-banned-yes');
    await it.shuts();
    await it.told(UNKNOWN_LATE(title), LATER_MS);
    const now = await it.page.evaluate(() => {
      const box = document.getElementById('ip-banned-late-error');
      const heading = document.getElementById('ip-banned-late-error-title');
      const words = document.createRange();
      words.selectNodeContents(heading.lastChild);
      const lines = [...words.getClientRects()];
      const icon = heading.querySelector('svg').getBoundingClientRect();
      const tall = parseFloat(getComputedStyle(heading).lineHeight);
      return {
        lines: new Set(lines.map((line) => Math.round(line.top))).size,
        tall: Math.round((heading.getBoundingClientRect().height / tall) * 10) / 10,
        over: Math.max(...lines.map((line) => line.right)) > document.getElementById('ip-banned-late-error-close').getBoundingClientRect().left,
        aside: box.scrollWidth - box.clientWidth,
        off: Math.abs(icon.top + icon.height / 2 - heading.getBoundingClientRect().top - tall / 2) > 0.6 || icon.width !== 20
      };
    });
    same([title === LONG ? now.lines > 1 : now.lines === (phone ? 2 : 1), now.tall === now.lines, now.over, now.aside, now.off], [true, true, false, 0, false], 'the lines, a heading as tall as its lines, under the close button, sideways, icon off the first line or squeezed');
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
