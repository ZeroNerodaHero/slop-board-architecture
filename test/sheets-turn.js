const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const ROUNDS = Number(process.env.ROUNDS || 1);
const SLOW_MS = 15000;
const BEFORE = '/before';
const NOW = Date.parse('2026-12-20T12:00:00Z');
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const until = async (ready, what, ms = SLOW_MS) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(40)) if (await ready()) return;
  throw new Error(`never: ${await (typeof what === 'function' ? what() : what)}`);
};

const person = (name) => ({ name, bio: 'a few words', verified: true, oauth_verified: false, avatar: null, presence: 'online', following: true });
const perms = { appearance: true, roles: true, channels: true, kick: true, ban: true, emotes: true, filter: true };
const group = {
  name: 'club', slug: 'club', title: 'club', tag: 100, badge: 'club', color: '#4f8bff', text_color: null, about: 'words', icon: null, banner: null, public: true, members: 3, mine: true, made_by: 'ann', created_at: 1, score: 1, muted: [],
  channels: [{ name: 'general', about: 'talk', home: true, can_delete: false, can_edit: true }]
};
const members = ['ann', 'fo3', 'pal1'].map((name) => ({ name, owner: name === 'ann', avatar: null, joined: 1700000000000, roles: [], timeout: null }));
const room = { ...group, owner: true, owner_role: 'owner', perms, roles: [], favorite: false, tab_title: null, pins: {}, voice: {}, roster: members, roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };
const line = (i) => ({ id: `m${10 + i}`, from: ['fo3', 'pal1'][i % 2], text: `words number ${i}`, verified: true, oauth_verified: false, groups: [], avatar: null, at: NOW + i * 1000, images: [], channel: 'general', reactions: [] });
const tech = { slug: 'tech', title: 'tech', hue: 120, slots: 100, threads: 0, posts: 0, images: 0, archived: 0, category: 'main' };
const dm = (id, from, to, text) => ({ id, from, to, text, at: NOW + id, images: [] });

const WORDS = { id: 'tttttttt101', kind: 'text', col: 1, row: 1, w: 8, h: 3, phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '', font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', md: 'words here', file: 0, bg: 0 };

function answer(p, me) {
  if (p === '/api/me') return me ? { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true } : { id: null, name: null, renamed_at: null };
  if (p === '/api/groups/club') return room;
  if (p === '/api/groups/club/messages') return { general: Array.from({ length: 12 }, (_, i) => line(i)) };
  if (p === '/api/groups/club/members') return { members, next: null };
  if (p === '/api/groups/club/emotes') return { emotes: [], max: 50, manage: true };
  if (p.endsWith('/pins')) return { pins: [] };
  if (p.endsWith('/before')) return { lines: [], next: null };
  if (p === '/api/groups') return me ? [group] : [];
  if (p === '/api/notifications') return me ? { settings: { follow: true, dm: true, chat: true, mention: true }, items: [] } : undefined;
  if (p === '/api/following') return me ? ['fo3', 'pal1'].map((name) => ({ ...person(name), followed_at: '2026-12-02T00:00:00Z', mutual: true })) : undefined;
  if (p === '/api/dms') return me ? [{ id: 'd1', name: 'fo3', verified: true, avatar: null, bio: '', presence: 'online', last: dm(1, 'fo3', 'ann', 'hello'), unread: 0 }] : undefined;
  if (p === '/api/dm/fo3') return { name: 'fo3', friends: true, lines: [dm(1, 'fo3', 'ann', 'hello')] };
  if (p === '/api/news') return { posts: [] };
  if (p === '/api/people') return [];
  if (p === '/api/oauth/providers') return { providers: [] };
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/boards') return { boards: [tech], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: NOW };
  if (p === '/api/boards/tech/threads') return { board: tech, threads: [], next: null };
  if (p === '/api/board-threads') return { boards: [{ slug: 'tech', threads: [], next: null }] };
  if (p === '/api/search/all') return Object.fromEntries(['boards', 'threads', 'replies', 'groups', 'people'].map((kind) => [kind, { items: [], more: false }]));
  if (p === '/api/me/board-filters') return { words: [] };
  const user = p.match(/^\/api\/users\/(\w+)$/);
  if (user) return { ...person(user[1]), followers: 3, joined_at: '2026-12-02T00:00:00Z', badge: null, socials: { layout: 'row', size: 'medium', links: [] } };
  if (p.endsWith('/presets')) return { slots: [null, null, null] };
  if (p.endsWith('/about-blocks') || p.endsWith('/about-blocks/draft')) return { cols: 16, pcols: 3, followers: 3, joined: null, avatar: null, changed: false, socials: { layout: 'row', size: 'medium', links: [] }, blocks: [WORDS] };
  return undefined;
}

const LAYERS = { search: '#home-search, #phone-board-search', login: '#auth-dialog', person: '#profile-popup', settings: '#user-modal', note: '#friends-note', bell: '#notifications-panel', chat: '#friend-chat', account: '#user-drawer', group: '#group-drawer', pins: '#pin-sheet', channel: '#channel-make', window: '#inspector-panel', timings: '#timings-panel', block: '#about-block-modal', preview: '#about-preview-modal' };

async function open(browser, engine, { path, out = false, windows = '', size }) {
  const { defaultBrowserType, ...device } = playwright.devices[engine === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
  const upright = size ?? (engine === 'webkit' ? { width: 390, height: 844 } : device.viewport);
  const context = await browser.newContext({ ...device, viewport: upright, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  if (windows)
    await context.addInitScript((shown) => {
      localStorage.setItem(shown === 'timings' ? 'settings.debugTimings' : 'settings.debugMessages', 'true');
      localStorage.setItem('settings.debugWindows', JSON.stringify({ messages: shown === 'messages', timings: shown === 'timings' }));
    }, windows);
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const body = answer(new URL(route.request().url()).pathname, !out);
    return route.fulfill({ status: body === undefined ? 404 : 200, contentType: 'application/json', body: JSON.stringify(body ?? { error: 'none' }) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(SLOW_MS);
  const at = { page, context, errors: [] };
  page.on('pageerror', (e) => e.message.includes('access control checks') || at.errors.push(e.message));
  at.now = () =>
    page
      .evaluate((layers) => {
        const shown = (e) => {
          const r = e?.getBoundingClientRect();
          return !!r && r.width > 2 && r.height > 2 && r.left < innerWidth - 2 && r.right > 2 && r.top < innerHeight - 2 && r.bottom > 2 && getComputedStyle(e).visibility !== 'hidden';
        };
        return Object.keys(layers).filter((name) => shown(document.querySelector(layers[name]))).sort().join(' ');
      }, LAYERS)
      .catch(() => 'a page that loads');
  at.shows = async (names, why) => {
    const want = [...new Set(names)].sort().join(' ');
    await until(async () => (await at.now()) === want, async () => `${why}: "${want}" is open, but "${await at.now()}" is`, 6000);
    await wait(120);
    const now = await at.now();
    if (now !== want) throw new Error(`${why}: "${want}" became "${now}"`);
  };
  at.front = (name) =>
    page.evaluate((sel) => {
      const box = document.querySelector(sel);
      const r = box.getBoundingClientRect();
      const [left, right, top, bottom] = [Math.max(0, r.left), Math.min(innerWidth, r.right), Math.max(0, r.top), Math.min(innerHeight, r.bottom)];
      return box.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2));
    }, LAYERS[name]);
  at.tap = (sel) => page.locator(sel).last().tap();
  at.size = async (wide) => {
    const to = wide ? { width: upright.height, height: upright.width } : upright;
    await page.setViewportSize(to);
    await page.waitForFunction((width) => innerWidth === width, to.width);
    await until(async () => (await page.locator(to.width >= 768 ? '#user-panel' : '#user-drawer').count()) === 1, 'the layout after a turn');
  };
  at.turn = async (ms, sideways) => {
    await at.size(true);
    await wait(ms);
    await sideways?.();
    await at.size(false);
    await wait(150);
  };
  at.back = async () => {
    await page.evaluate(() => history.back());
    await wait(200);
  };
  at.escapes = async (...names) => {
    for (let i = 0; i <= names.length; i += 1) {
      await at.shows(names.slice(i), i ? `escape ${i}` : 'before escape');
      await wait(300);
      if (i < names.length) await page.keyboard.press('Escape');
    }
  };
  at.closes = async (...names) => {
    for (let i = 0; i <= names.length; i += 1) {
      await at.shows(names.slice(i), i ? `back press ${i}` : 'before back');
      if (i === names.length) break;
      await until(() => at.front(names[i]), `${names[i]} is drawn in front before back press ${i + 1}`);
      await at.back();
    }
    const left = await page.evaluate(() => ({ path: location.pathname, sheet: !!history.state?.mobileSheet, steps: history.length }));
    if (left.path !== path || left.sheet || left.steps !== at.steps + 1) throw new Error(`the page after the last sheet: ${JSON.stringify(left)}, ${at.steps} steps at the start`);
    await at.back();
    await until(() => new URL(page.url()).pathname === BEFORE, 'the next back leaves the page');
  };
  await context.route(`${BASE}${BEFORE}`, (route) => route.fulfill({ contentType: 'text/html', body: '<title>before</title>' }));
  await page.goto(`${BASE}${BEFORE}`);
  at.steps = (await page.evaluate(() => history.length)) + 1;
  await page.goto(`${BASE}${path}`);
  await page.locator(path.startsWith('/profile') ? '#about-edit' : '#user-drawer-open').first().waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await wait(500);
  return at;
}

const NAME = (name) => `#chat-lines [data-from="${name}"][role=button]`;
const byScript = (at, sel) =>
  at.page.waitForFunction((sel) => {
    const found = [...document.querySelectorAll(sel)].at(-1);
    found?.click();
    return found !== undefined;
  }, sel);
const steps = {
  account: (at) => at.tap('#user-drawer-open'),
  login: (at) => at.tap('#account-login'),
  settings: (at) => at.tap('#settings'),
  chat: (at) => at.tap('#friend-fo3'),
  group: (at) => at.tap('#group-drawer-open'),
  channel: (at) => at.tap('#group-channel-add'),
  pins: (at) => at.tap('#pin-sheet-open'),
  note: (at) => at.tap('#profile-popup-follow')
};
const member = (at) => at.tap('#group-drawer >> text=pal1');
const spoke = (at, name = 'pal1') => byScript(at, NAME(name));
const spokeSideways = async (at, name) => {
  await spoke(at, name);
  await at.page.locator('#profile-popup').waitFor();
  await wait(200);
};
const bellSideways = async (at) => {
  await at.tap('#notifications');
  await at.page.locator('#notifications-panel').waitFor();
  await wait(200);
};
const sideways = {
  bell: bellSideways,
  block: async (at) => {
    await at.page.locator('#about-canvas [data-block] > [role=button]').first().click();
    await at.page.locator('#about-block-modal').waitFor();
  },
  preview: async (at) => {
    await at.page.locator('#about-preview').click();
    await at.page.locator('#about-preview-modal').waitFor();
  }
};
const chatSideways = async (at) => {
  const { page } = at;
  const panel = () =>
    until(async () => {
      await page.evaluate(() => document.activeElement?.blur());
      await wait(150);
      await page.locator('#you').focus();
      await wait(150);
      return page.evaluate(() => document.querySelector('#user-panel').dataset.open === 'true');
    }, 'the side panel opens');
  await page.mouse.move(200, 5);
  await page.keyboard.press('Tab');
  await panel();
  await page.locator('#friend-chat-fo3').last().focus();
  await page.keyboard.press('Enter');
  await until(() => page.evaluate(() => !!document.activeElement?.closest('#friend-chat')), 'the chat has the focus');
  await panel();
};
const NEWS = { path: '/people', out: true };
const CLUB = { path: '/groups/club' };
const PAIRS = {
  'account, log in': { ...NEWS, open: [['account', steps.account], ['login', steps.login]] },
  'group drawer, member': { ...CLUB, open: [['group', steps.group], ['person', member]] },
  'pins, person': { ...CLUB, open: [['pins', steps.pins], ['person', spoke]] },
  'group drawer, new channel': { ...CLUB, open: [['group', steps.group], ['channel', steps.channel]] }
};
const names = (pair) => pair.open.map(([name]) => name);
const opened = async (at, pair) => {
  for (const [i, [name, step]] of pair.open.entries()) {
    await step(at);
    await at.shows(names(pair).slice(0, i + 1), `${name} opens`);
  }
};

const CASES = {
  ...Object.fromEntries(
    Object.entries(PAIRS).flatMap(([what, pair]) => [
      ...[300, 1000, 3000].map((ms) => [
        `${what}: ${ms} ms sideways`,
        {
          ...pair,
          run: async (at) => {
            await opened(at, pair);
            await at.turn(ms);
            await at.closes(...names(pair).reverse());
          }
        }
      ]),
      [
        `${what}: three turns`,
        {
          ...pair,
          run: async (at) => {
            await opened(at, pair);
            for (let i = 0; i < 3; i += 1) await at.turn(300);
            await at.closes(...names(pair).reverse());
          }
        }
      ]
    ])
  ),
  'no turn: account, log in': { ...NEWS, run: async (at) => (await opened(at, PAIRS['account, log in']), at.closes('login', 'account')) },
  'a channel dialog opened sideways over a chat': {
    ...CLUB,
    run: async (at) => {
      await spoke(at);
      await at.shows(['person'], 'the person opens');
      await at.tap('#profile-popup-message');
      await at.shows(['chat'], 'the chat opens');
      await at.turn(400, async () => {
        await byScript(at, '#group-channel-add');
        await at.page.locator('#channel-make').waitFor();
      });
      await at.closes('channel', 'chat');
    }
  },
  'escape sideways closes only the dialog': {
    ...CLUB,
    run: async (at) => {
      await opened(at, PAIRS['group drawer, member']);
      await at.turn(400, () => at.page.keyboard.press('Escape'));
      await at.closes('group');
    }
  },
  'a person opened sideways over the group drawer': {
    ...CLUB,
    run: async (at) => {
      await steps.group(at);
      await at.shows(['group'], 'the drawer opens');
      await at.turn(400, () => spokeSideways(at));
      await at.closes('person', 'group');
    }
  },
  'a person opened sideways over a chat': {
    ...CLUB,
    run: async (at) => {
      await spoke(at);
      await at.shows(['person'], 'the person opens');
      await at.tap('#profile-popup-message');
      await at.shows(['chat'], 'the chat opens');
      await at.turn(400, () => spokeSideways(at, 'fo3'));
      await at.closes('person', 'chat');
    }
  },
  ...Object.fromEntries(
    ['messages', 'timings'].flatMap((windows) =>
      [0, 1].map((turns) => {
        const under = windows === 'messages' ? 'window' : 'timings';
        return [
          `the account page over the ${windows} window: ${turns} turns`,
          {
            path: '/people',
            windows,
            run: async (at) => {
              await at.shows([under], 'the window is there');
              await steps.account(at);
              await at.shows([under, 'account'], 'the account page opens');
              if (turns) await at.turn(400);
              await at.closes('account', under);
            }
          }
        ];
      })
    )
  ),
  'notifications opened sideways over the pins': {
    ...CLUB,
    run: async (at) => {
      await steps.pins(at);
      await at.shows(['pins'], 'the pins open');
      await at.turn(400, () => bellSideways(at));
      await at.closes('bell', 'pins');
    }
  },
  ...Object.fromEntries(
    ['pins', 'group'].flatMap((under) => [1, 3].map((turns) => [
      `the ${under} under a chat under notifications: ${turns} turns`,
      {
        ...CLUB,
        run: async (at) => {
          await steps[under](at);
          await at.shows([under], 'the sheet opens');
          await (under === 'group' ? member(at) : spoke(at));
          await at.shows([under, 'person'], 'the person opens');
          await at.tap('#profile-popup-message');
          await at.shows([under, 'chat'], 'the chat opens');
          await at.turn(400, () => bellSideways(at));
          for (let i = 1; i < turns; i += 1) await at.turn(400);
          await at.closes('bell', 'chat', under);
        }
      }
    ]))
  ),
  'the account page under a chat under notifications': {
    path: '/people',
    run: async (at) => {
      await steps.account(at);
      await at.shows(['account'], 'the account page opens');
      await steps.chat(at);
      await at.shows(['account', 'chat'], 'the chat opens');
      await at.turn(400, () => bellSideways(at));
      await at.closes('bell', 'chat', 'account');
    }
  },
  'a debug window pressed sideways over a chat': {
    path: '/people',
    windows: 'messages',
    run: async (at) => {
      await at.shows(['window'], 'the window is there');
      await steps.account(at);
      await at.shows(['window', 'account'], 'the account page opens');
      await steps.chat(at);
      await at.shows(['window', 'account', 'chat'], 'the chat opens');
      await at.turn(400, () => at.tap('#inspector-panel header span'));
      await at.closes('window', 'chat', 'account');
    }
  },
  'notifications opened sideways over a chat': {
    ...CLUB,
    run: async (at) => {
      await spoke(at);
      await at.shows(['person'], 'the person opens');
      await at.tap('#profile-popup-message');
      await at.shows(['chat'], 'the chat opens');
      await at.turn(400, () => bellSideways(at));
      await at.closes('bell', 'chat');
    }
  },
  ...Object.fromEntries(
    ['closes', 'escapes'].flatMap((how) => [
      ...['account', 'group', 'pins'].map((under) => [
        `notifications opened sideways over ${under}: ${how}`,
        {
          ...CLUB,
          run: async (at) => {
            await steps[under](at);
            await at.shows([under], `${under} opens`);
            await at.turn(400, () => bellSideways(at));
            await at[how]('bell', under);
          }
        }
      ]),
      ...['account', 'group'].map((over) => [
        `${over} over the pins: ${how}`,
        {
          ...CLUB,
          run: async (at) => {
            await steps.pins(at);
            await at.shows(['pins'], 'the pins open');
            await steps[over](at);
            await at.shows([over, 'pins'], `${over} opens`);
            await at[how](over, 'pins');
          }
        }
      ]),
      ...[0, 1, 3].map((turns) => [
        `the pins under account and chat: ${turns} turns, ${how}`,
        {
          ...CLUB,
          run: async (at) => {
            await steps.pins(at);
            await at.shows(['pins'], 'the pins open');
            await steps.account(at);
            await at.shows(['account', 'pins'], 'the account page opens');
            await steps.chat(at);
            await at.shows(['account', 'chat', 'pins'], 'the chat opens');
            for (let i = 0; i < turns; i += 1) await at.turn(400);
            await at[how]('chat', 'account', 'pins');
          }
        }
      ]),
      ...['bell', 'block', 'preview'].map((under) => [
        `a chat of the side panel over the ${under}: ${how}`,
        {
          path: '/profile/ann',
          run: async (at) => {
            if (under !== 'bell') {
              await at.tap('#about-edit');
              await at.page.locator('#about-canvas [data-block]').first().waitFor();
            }
            await at.turn(400, async () => {
              await sideways[under](at);
              await chatSideways(at);
            });
            await at.shows(['account', 'chat', under], 'all are open');
            await at[how]('chat', 'account', under);
          }
        }
      ])
    ])
  ),
  'escape closes the account page, then the search': {
    path: '/',
    run: async (at) => {
      await at.tap('#home-search-open');
      await at.shows(['search'], 'the search opens');
      await steps.account(at);
      await at.shows(['search', 'account'], 'the account page opens');
      await at.escapes('account', 'search');
    }
  },
  ...Object.fromEntries(
    [{ width: 360, height: 740 }, undefined].flatMap((size) => [0, 1, 3].map((turns) => [
      `notifications over the account page${size ? ' at 360x740' : ''}: ${turns} turns`,
      {
        path: '/people',
        size,
        run: async (at) => {
          await steps.account(at);
          await at.shows(['account'], 'the account page opens');
          await at.tap('#notifications-new');
          await at.shows(['account', 'bell'], 'the notifications open');
          for (let i = 0; i < turns; i += 1) await at.turn(400);
          await at.closes('bell', 'account');
        }
      }
    ]))
  ),
  ...Object.fromEntries(
    [['the phone home', '/', '#home-search-open'], ['a phone board', '/board/tech', '#board-search-open']].flatMap(([where, path, opener]) =>
      [['account'], ['account', 'bell'], ['account', 'chat']].flatMap((over) => [0, 1, 3].map((turns) => [
        `the search of ${where} under ${over.join(' and ')}: ${turns} turns`,
        {
          path,
          run: async (at) => {
            await at.tap(opener);
            await at.shows(['search'], 'the search opens');
            await at.page.keyboard.type('hello');
            await steps.account(at);
            await at.shows(['search', 'account'], 'the account page opens');
            if (over.includes('bell')) await at.tap('#notifications-new');
            if (over.includes('chat')) await steps.chat(at);
            await at.shows(['search', ...over], 'all are open');
            for (let i = 0; i < turns; i += 1) await at.turn(400);
            await at.closes(...[...over].reverse(), 'search');
          }
        }
      ]))
    )
  ),
  'the side panel opened sideways does not come back beside the group drawer': {
    ...CLUB,
    run: async (at) => {
      await steps.group(at);
      await at.shows(['group'], 'the drawer opens');
      await at.turn(400, async () => {
        await at.page.mouse.move(400, 200);
        await at.page.mouse.move(30, 150);
        await until(() => at.page.evaluate(() => document.querySelector('#user-panel').dataset.open === 'true'), 'the side panel opens');
      });
      await at.closes('group');
    }
  }
};

(async () => {
  const jobs = ENGINES.flatMap((engine) => Object.entries(CASES).filter(([name]) => ONLY.test(name)).flatMap(([name, one]) => Array.from({ length: ROUNDS }, (_, i) => ({ engine, name, one, i }))));
  const browsers = Object.fromEntries(await Promise.all(ENGINES.map(async (engine) => [engine, await playwright[engine].launch()])));
  const bad = new Map();
  let next = 0;
  await Promise.all(
    Array.from({ length: LANES * ENGINES.length }, async () => {
      while (next < jobs.length) {
        const { engine, name, one, i } = jobs[next++];
        let at;
        try {
          at = await open(browsers[engine], engine, one);
          await one.run(at);
          if (at.errors.length) throw new Error(`the page threw: ${at.errors[0]}`);
          if (ROUNDS === 1) console.log(`ok   ${engine} ${name}`);
        } catch (err) {
          const key = `${engine} ${name}`;
          bad.set(key, (bad.get(key) || 0) + 1);
          console.log(`FAIL ${key}${ROUNDS > 1 ? ` round ${i + 1}` : ''}: ${String(err.message).split('\n')[0]}`);
        } finally {
          await at?.context.close().catch(() => undefined);
        }
      }
    })
  );
  await Promise.all(Object.values(browsers).map((b) => b.close()));
  const failed = [...bad.values()].reduce((a, b) => a + b, 0);
  console.log(`${jobs.length - failed} of ${jobs.length} passed`);
  for (const [key, n] of bad) console.log(`  ${key}: ${n} of ${ROUNDS} failed`);
  process.exit(failed ? 1 : 0);
})();
