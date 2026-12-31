const playwright = require('./browser');
const { mkdirSync } = require('node:fs');
const { join } = require('node:path');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const SHOTS = process.env.SHOTS || '';
const NOW = Date.now();
const WORDS = 'words i typed';
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const board = { slug: 'g', title: 'technology', hue: 60, slots: 100, threads: 1, posts: 3, images: 0, archived: 0, category: 'main' };
const card = { slug: 't1-g', board: 'g', subject: 'a line', opNum: 1, createdAt: NOW - 1500000, bumpedAt: NOW - 900000, replies: 2, images: 0, views: 3, sticky: false, sunk: false, excerpt: 'post 0', thumb: null };
const draft = { id: 'kept', mode: 'thread', board: 'g', boardTitle: 'technology', subject: 'a kept draft', text: WORDS, media: [], at: NOW - 600000 };
const ANSWERS = {
  '/api/me': { id: '00000000-0000-0000-0000-000000000001', name: 'billy', renamed_at: null, has_password: true, held: [], oauth_verified: true },
  '/api/users/billy': { name: 'billy', bio: 'words', verified: true, avatar: null, presence: 'online', followers: 3 },
  '/api/me/board-filters': { words: [] },
  '/api/notifications': { settings: {}, items: [] },
  '/api/boards': { boards: [board], totals: { threads: 1, posts: 3, images: 0, archived: 0 }, at: NOW },
  '/api/boards/g/threads': { board, threads: [card], next: null },
  '/api/groups': [],
  '/api/following': [],
  '/api/dms': [],
  '/api/news': { posts: [] }
};
const group = {
  name: 'slop', slug: 'slop', title: 'slop', tag: 100, badge: 'slop', color: '#4f8bff', text_color: null, about: '', icon: null, banner: null, public: true, members: 2, mine: true, made_by: 'ann', created_at: 1, score: 1,
  channels: [{ name: 'general', about: 'talk', home: true, can_delete: false }], muted: []
};
const members = ['ann', 'billy'].map((name) => ({ name, owner: name === 'ann', avatar: null, joined: 1, roles: [], timeout: null }));
const room = { ...group, owner: false, owner_role: 'owner', perms: {}, roles: [], favorite: false, tab_title: null, pins: {}, voice: {}, roster: members, roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };
const keepers = { id: '00000000-0000-4000-8000-00000000000a', epoch: 1, rotate_since: null, keeper: true, keepers: ['ann'], pending_count: 0 };
const owned = { ...room, made_by: 'billy', owner: true, perms: { appearance: true, roles: true, channels: true, kick: true, ban: true, emotes: true, filter: true }, roster: ['billy', 'ann', 'carol'].map((name) => ({ ...members[0], name, owner: name === 'billy' })), shield: keepers };
const SLOW = 6000;
const later = (status, body) => async () => {
  await wait(SLOW);
  return { status, body };
};
const GROUP = {
  '/api/groups': [group],
  '/api/groups/slop': room,
  '/api/groups/slop/messages': { general: [] },
  '/api/groups/slop/members': members,
  '/api/groups/slop/emotes': { emotes: [], max: 50, manage: false },
  '/api/groups/slop/leave': later(500, { error: 'try later' })
};
const OWNED = { ...GROUP, '/api/groups': [{ ...group, made_by: 'billy', shield: keepers }], '/api/groups/slop': owned, '/api/groups/slop/members': { members: owned.roster, next: null }, '/api/groups/slop/join-requests': [], '/api/groups/slop/pins': { pins: [] } };
const PICTURE = {
  '/api/users/billy': { name: 'billy', bio: 'words', verified: true, avatar: 5, custom_avatar: 5, presence: 'online', followers: 3 },
  '/api/users/billy/about-blocks': { blocks: [], cols: 16, pcols: 3, followers: 3, joined: null, avatar: 5, socials: { layout: 'row', size: 'medium', links: [] } },
  '/api/users/billy/avatar/use': later(500, { error: 'try later' })
};
const LINK = Buffer.alloc(16, 7).toString('base64url');
const shield = (link) => {
  let key = null;
  return {
    '/api/shield/config': { enabled: { keys: true, dms: true, media: false, groups: false, unfurl: false, passkeys: false, link, optin: true }, allowed: true, rp_id: 'localhost', moderation_keys: [], limits: {} },
    '/api/shield/me': () => ({ status: 200, body: { key, history: [], logins: 2 } }),
    '/api/shield/passkeys': { passkeys: [] },
    '/api/shield/keys': (sent) => {
      key = { created_ms: NOW, ...sent };
      return { status: 200, body: { key } };
    },
    '/api/shield/links': { link_id: LINK, handle: 'abcd' },
    [`/api/shield/links/${LINK}/commit`]: {},
    [`/api/shield/links/${LINK}/reveal`]: {},
    [`/api/shield/links/${LINK}/seal`]: later(500, { error: 'try later' }),
    [`/api/shield/links/${LINK}`]: { state: 'joined', via: 1, epk_j: Buffer.alloc(32, 9).toString('base64url'), peer: { device: 'phone', place: 'home', at: NOW } }
  };
};
const KEY = { kid: 'A'.repeat(22), created_ms: 1700000000000 };
const PAL = { name: 'pal1', bio: '', verified: true, avatar: null, presence: 'online', followed_at: '2026-12-01T00:00:00Z', mutual: true };
const asked = (by, key) => () => ({
  ...shield(false),
  ...(key && { '/api/shield/me': { key, history: [], logins: 2 } }),
  '/api/following': [PAL],
  '/api/dms': [{ ...PAL, id: '00000000-0000-0000-0000-000000000022', last: null, unread: 0, has_page: false, shield_on: false }],
  '/api/dm/pal1': { name: 'pal1', friends: true, lines: [], shield: { on: false, by: null, at: null, optin: true, pending: { by, at: NOW - 60000 } } },
  '/api/dm/pal1/shield/decline': { pending: null }
});
const GUEST = { '/api/me': null, '/api/oauth/signup': { provider: 'github', suggested: 'newname' }, '/api/names/newname': { free: true }, '/api/config/turnstile': { enabled: true, siteKey: 'k' } };

async function open(browser, path, { answers = {}, drafts = [], viewport = { width: 1280, height: 800 } }) {
  const known = { ...ANSWERS, ...(typeof answers === 'function' ? answers() : answers) };
  const context = await browser.newContext({ viewport, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript((kept) => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    HTMLMediaElement.prototype.play = () => Promise.resolve();
    delete window.AudioContext;
    delete window.webkitAudioContext;
    window.localStorage.setItem('settings.userTab.v1', '"security"');
    if (kept.length > 0) window.localStorage.setItem('board.drafts', JSON.stringify(kept));
  }, drafts);
  await context.routeWebSocket(/.*/, (socket) => {
    socket.onMessage((raw) => {
      const { type, rev, topics = [] } = JSON.parse(raw);
      if (type === 'hello') socket.send(JSON.stringify({ type: 'ready', v: 1, beat: 20000 }));
      if (type === 'sub') socket.send(JSON.stringify({ type: 'subbed', rev, topics }));
    });
  });
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.abort());
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const answer = known[new URL(route.request().url()).pathname];
    const { status, body } = typeof answer === 'function' ? await answer(route.request().postDataJSON()) : { status: answer ? 200 : 404, body: answer };
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body ?? null) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(`${BASE}${path}`, { waitUntil: 'load' });
  return { context, page };
}

const FORM = '#new-thread-dialog';
const READY = '#board-tools > div:not([inert]) #board-new-thread';
const up = (page, selector) => page.evaluate((s) => !!document.querySelector(s)?.open, selector);
const seen = (page, selector) => page.locator(`${selector}[open]`).waitFor();
const escape = async (page) => {
  await page.keyboard.press('Escape');
  await wait(400);
};
const row = async (page, times, gap = 300) => {
  for (let n = 0; n < times; n += 1) {
    await page.keyboard.press('Escape');
    await wait(gap);
  }
  await wait(400);
};
const typed = (page) => page.evaluate(() => [document.querySelector('#thread-subject')?.value, document.querySelector('#thread-text')?.value].join('|'));

async function form(page) {
  await page.locator('#board-new-thread').first().click();
  await seen(page, FORM);
}

async function filled(page) {
  await form(page);
  await page.locator('#thread-subject').fill('hello');
  await page.locator('#thread-text').fill(WORDS);
  await wait(300);
}

async function oneEscape(page, question, window) {
  await seen(page, question);
  await wait(200);
  await escape(page);
  expect(await up(page, window), `escape on ${question} closed ${window} too`);
  expect(!(await up(page, question)), `escape did not close ${question}`);
}

const leaving = (press) => async (page) => {
  await filled(page);
  await press(page);
  await oneEscape(page, '#thread-keep', FORM);
  expect((await typed(page)) === `hello|${WORDS}`, `the form holds ${await typed(page)}`);
  await escape(page);
  expect(await up(page, '#thread-keep'), 'the next escape does not ask again');
  expect(await up(page, FORM), 'the next escape closed the form');
};

const keeping = (press) => async (page) => {
  await filled(page);
  await press(page);
  await seen(page, '#thread-keep');
  const at = await page.evaluate(() => document.activeElement?.id);
  await page.keyboard.press('Enter');
  await page.locator(FORM).waitFor({ state: 'detached' });
  const kept = await page.evaluate(() => JSON.parse(window.localStorage.getItem('board.drafts') ?? '[]').map((one) => `${one.subject}|${one.text}`).join());
  expect(at === 'thread-keep-yes' && kept === `hello|${WORDS}`, `the question opens on ${at}, and after enter the drafts are "${kept}"`);
  await form(page);
  const listed = await page.locator('#thread-draft-list li').allInnerTexts();
  expect(listed.length === 1 && listed[0].includes('hello') && listed[0].includes(WORDS), `the drafts list shows ${JSON.stringify(listed)}`);
};
const ASKED = {
  'by escape': (page) => page.keyboard.press('Escape'),
  'by the x': (page) => page.locator('#new-thread-close').click(),
  'by cancel': (page) => page.locator('#thread-cancel').click()
};
const SIZES = { phone: { width: 390, height: 844 }, computer: { width: 1280, height: 800 } };

const inARow = (times, asked) => async (page) => {
  await filled(page);
  await row(page, times);
  expect(await up(page, FORM), `${times} escapes in a row closed the form`);
  expect((await up(page, '#thread-keep')) === asked, asked ? 'the last escape does not ask' : 'the last escape left the question open');
  expect((await typed(page)) === `hello|${WORDS}`, `the form holds ${await typed(page)}`);
};

const working = (window, begin, error) => async (page) => {
  await begin(page);
  await row(page, 3);
  expect(await up(page, window), `three escapes closed ${window} while it works`);
  if (error) await seen(page, error);
};

async function shieldWords(page) {
  await page.locator('#settings').first().dispatchEvent('click');
  await page.locator('#shield-setup').click();
  await seen(page, '#shield-setup-dialog');
  await page.locator('#shield-intro-next').click();
  await page.locator('#shield-kit-words').waitFor();
  await wait(300);
}

async function wroteWords(page) {
  await shieldWords(page);
  const words = await page.locator('#shield-kit-words li').evaluateAll((all) => all.map((li) => li.lastElementChild.textContent.trim()));
  await page.locator('#shield-wrote').click();
  for (const input of await page.locator('[id^=shield-confirm-]:is(input)').all()) {
    const at = Number((await input.getAttribute('id')).split('-').at(-1));
    await input.fill(words[at - 1]);
  }
  await page.keyboard.press('Enter');
  return words;
}

async function givingKeys(page) {
  const words = await wroteWords(page);
  await page.locator('#shield-link-start').click();
  await page.locator('#shield-link-give').click();
  await page.locator('#shield-link-words, #shield-link-giving, #shield-link form').first().waitFor();
  if (!(await page.locator('#shield-link-giving').count())) {
    const inputs = await page.locator('#shield-link form input').all();
    for (const [n, input] of inputs.entries()) await input.fill(words[n]);
    await page.locator('#shield-link form button[type=submit]').click();
  }
  await page.locator('#shield-link-giving').waitFor();
}

const ASK = '#shield-optin-screen';
const focused = (page) => page.evaluate(() => document.activeElement?.id);
const CHAT_BY = {
  phone: async (page) => {
    await page.locator('#user-drawer-open').first().click();
    await page.locator('#dms-open').click();
    await page.locator('#friend-chat-pick-pal1').first().click();
  },
  computer: async (page) => {
    await page.locator('#you').focus();
    await page.locator('#friend-chat-pal1').first().click();
  }
};

async function chat(page, size, ready) {
  if (ready) {
    await page.setViewportSize(SIZES.computer);
    await wroteWords(page);
    await page.locator('#shield-on').waitFor();
    await page.setViewportSize(SIZES[size]);
    await page.goto(`${BASE}/`, { waitUntil: 'load' });
  }
  await CHAT_BY[size](page);
  await page.locator('#friend-chat-shield').waitFor();
}

const askStays = (size, yes) => async (page) => {
  const sent = [];
  page.on('request', (one) => one.method() !== 'GET' && /\/api\/dm\/.*\/shield/.test(one.url()) && sent.push(new URL(one.url()).pathname));
  await chat(page, size, yes === 'accept');
  const opens = async (how, press) => {
    await press();
    await seen(page, ASK);
    const at = await focused(page);
    const word = await page.locator(`${ASK}-yes`).innerText();
    await page.keyboard.press('Enter');
    await page.locator(ASK).waitFor({ state: 'detached' });
    await wait(300);
    const bar = await page.locator('#friend-chat-shield-ask').allInnerTexts();
    expect(word === yes, `the window asks to ${word}, not to ${yes}`);
    expect(at === 'shield-optin-screen-close' && sent.length === 0 && bar.length === 1 && bar[0].includes('private dm pending'), `opened by ${how} the window is on ${at}, after enter the page sent "${sent}" and the bar is ${JSON.stringify(bar)}`);
  };
  await opens('a press', () => page.locator('#friend-chat-shield-view').click());
  await opens('a key', () => page.locator('#friend-chat-shield-view').press('Enter'));
};

const HALF_TYPED = { isComposing: true, keyCode: 229 };
const searching = (window, box, ready, kept = () => undefined) => async (page) => {
  await page.locator('#group-manage').waitFor();
  await ready(page);
  await page.locator(box).click();
  await page.keyboard.type('zz');
  const holds = async (words, when) => {
    await wait(400);
    expect(await up(page, window), `${when} closed ${window}`);
    expect((await page.inputValue(box)) === words, `after ${when} the search holds "${await page.inputValue(box)}", not "${words}"`);
    await kept(page, when);
  };
  await holds('zz', 'typing');
  await page.evaluate((more) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true, ...more })), HALF_TYPED);
  await holds('zz', 'escape in a half typed word');
  await page.keyboard.press('Escape');
  await holds('', 'escape in a search with words');
  await escape(page);
  expect(!(await up(page, window)), `escape in an empty search does not close ${window}`);
};

const arriving = (before, after) => {
  let come;
  const answers = () => {
    const held = new Promise((done) => (come = done));
    const list = async () => {
      await held;
      return { status: 200, body: ANSWERS['/api/boards/g/threads'] };
    };
    return { '/api/boards/g/threads': list };
  };
  return [
    '/board/g',
    async (page) => {
      await page.locator(READY).waitFor();
      expect((await page.locator('#board-skeleton-grid').count()) === 1, 'the list is there too early');
      await before(page);
      come();
      await page.locator('a[href="/board/g/t1-g"]').first().waitFor();
      await wait(200);
      await after(page);
      await seen(page, FORM);
    },
    { answers }
  ];
};

const CASES = {
  'enter on new thread, picked before the list arrives': arriving((page) => page.locator(READY).focus(), (page) => page.keyboard.press('Enter')),
  'a press on new thread, held while the list arrives': arriving(
    async (page) => {
      await page.locator(READY).hover();
      await page.mouse.down();
    },
    (page) => page.mouse.up()
  ),
  'three escapes in a row on a form with words': ['/board/g', inARow(3, true)],
  'four escapes in a row on a form with words': ['/board/g', inARow(4, false)],
  'seven escapes in a row on a form with words': ['/board/g', inARow(7, true)],
  'two fast escapes on the question': [
    '/board/g',
    async (page) => {
      await filled(page);
      await page.locator('#new-thread-close').click();
      await seen(page, '#thread-keep');
      await wait(200);
      await row(page, 2, 0);
      expect(await up(page, FORM), 'two fast escapes closed the form');
      expect((await typed(page)) === `hello|${WORDS}`, `the form holds ${await typed(page)}`);
    }
  ],
  'a held escape asks once': [
    '/board/g',
    async (page) => {
      await filled(page);
      for (let n = 0; n < 8; n += 1) {
        await page.keyboard.down('Escape');
        await wait(40);
      }
      await page.keyboard.up('Escape');
      await wait(400);
      expect(await up(page, FORM), 'a held escape closed the form');
      expect(await up(page, '#thread-keep'), 'a held escape closed the question it opened');
    }
  ],
  'a half typed word, then an empty form': [
    '/board/g',
    async (page) => {
      await page.locator(READY).focus();
      await page.keyboard.press('Enter');
      await seen(page, FORM);
      await page.locator('#thread-subject').fill('hello');
      await page.locator('#thread-text').fill(WORDS);
      await wait(300);
      await page.evaluate(() => document.querySelector('#thread-text').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 229, bubbles: true, cancelable: true })));
      await wait(300);
      expect(!(await up(page, '#thread-keep')), 'escape in a half typed word asks');
      await page.locator('#thread-subject').fill('');
      await page.locator('#thread-text').fill('');
      await wait(300);
      await escape(page);
      expect(!(await up(page, FORM)), 'escape does not close an empty form');
      expect((await page.evaluate(() => document.activeElement?.id)) === 'board-new-thread', 'the focus is not back on the button');
    }
  ],
  'leaving a group while it works': [
    '/groups/slop',
    working(
      '#room-leave-confirm',
      async (page) => {
        await page.locator('#room-leave').click();
        await page.locator('#room-leave-confirm-yes').click();
        await wait(200);
      },
      '#room-leave-confirm-error-dialog'
    ),
    { answers: GROUP }
  ],
  'the search of the keepers with one picked': [
    '/groups/slop?manage',
    async (page) => {
      await searching(
        '#group-shield-keepers',
        '#group-keeper-picker-search',
        async () => {
          await page.locator('#group-keepers-edit').click();
          await page.locator('#group-keeper-picker [data-member=carol] button').click();
        },
        async (_, when) => {
          const count = await page.locator('#group-keeper-picker-count').innerText();
          expect(count === '2/10', `after ${when} ${count} are picked`);
        }
      )(page);
      expect(await up(page, '#group-manage'), 'the group settings closed with the keepers');
    },
    { answers: OWNED }
  ],
  'the search of the members in group settings': [
    '/groups/slop?manage',
    searching('#group-manage', '#manage-members-search', (page) => page.locator('#manage-tab-members').click()),
    { answers: OWNED }
  ],
  'the picture window while it saves': [
    '/profile/billy',
    working('#avatar-dialog', async (page) => {
      await page.locator('#profile-picture').click();
      await page.locator('#profile-change-picture').click();
      await seen(page, '#avatar-dialog');
      await page.locator('label[for=avatar-dialog-generated]').click();
      await page.locator('#avatar-dialog-save').click();
      await wait(200);
    }),
    { answers: PICTURE }
  ],
  'the shield setup with words': [
    '/',
    async (page) => {
      await shieldWords(page);
      await row(page, 3);
      expect(await up(page, '#shield-setup-dialog'), 'three escapes closed the setup');
      expect(await up(page, '#shield-discard'), 'the third escape does not ask');
      await row(page, 1);
      expect(await up(page, '#shield-setup-dialog'), 'the fourth escape closed the setup');
      expect(!(await up(page, '#shield-discard')), 'the fourth escape left the question open');
    },
    { answers: () => shield(false) }
  ],
  'the phone link while it gives keys': ['/', working('#shield-link-dialog', givingKeys), { answers: () => shield(true) }],
  ...Object.fromEntries(Object.entries(ASKED).map(([how, press]) => [`keep as draft, asked ${how}`, ['/board/g', leaving(press)]])),
  ...Object.fromEntries(
    Object.entries(SIZES).flatMap(([size, viewport]) =>
      Object.entries(ASKED).map(([how, press]) => [`enter keeps the draft, asked ${how}, ${size}`, ['/board/g', keeping(press), { viewport }]])
    )
  ),
  ...Object.fromEntries(
    Object.keys(SIZES).flatMap((size) =>
      Object.entries({ 'set up': null, 'unlock to accept': KEY, accept: null }).map(([yes, key]) => [`enter leaves a private chat ask, ${yes}, ${size}`, ['/', askStays(size, yes), { answers: asked('pal1', key), viewport: SIZES[size] }]])
    )
  ),
  'my own private chat ask opens on close': [
    '/',
    async (page) => {
      await chat(page, 'computer');
      await page.locator('#friend-chat-shield').click();
      await seen(page, ASK);
      expect((await focused(page)) === 'shield-optin-screen-no', `the window opens on ${await focused(page)}`);
      expect((await page.locator(`${ASK}-no`).innerText()) === 'close', 'the no is not close');
    },
    { answers: asked('billy', null) }
  ],
  'delete draft': [
    '/board/g',
    async (page) => {
      await form(page);
      await page.locator('#thread-tab-drafts').click();
      await page.locator('#thread-draft-delete').click();
      await oneEscape(page, '#draft-delete', FORM);
      expect((await page.evaluate(() => JSON.parse(window.localStorage.getItem('board.drafts')).length)) === 1, 'the draft is gone');
      await escape(page);
      expect(!(await up(page, FORM)), 'the next escape does not close a form with nothing in it');
    },
    { drafts: [draft] }
  ],
  'the format window over a form with words': [
    '/board/g',
    async (page) => {
      await filled(page);
      await page.locator('#thread-format').click();
      await oneEscape(page, '[id^=thread-format][data-sheet]', FORM);
      expect(!(await up(page, '#thread-keep')), 'escape on the format window asks to keep a draft');
    }
  ],
  'a file window closed with nothing picked': [
    '/board/g',
    async (page) => {
      await form(page);
      await page.evaluate(() => {
        const input = document.querySelector('#new-thread-dialog input[type=file]');
        input.dispatchEvent(new Event('cancel', { bubbles: true }));
      });
      await wait(300);
      expect(await up(page, FORM), 'the form is gone');
    }
  ],
  'human check notice over the name pick': [
    '/oauth?pick',
    async (page) => {
      await oneEscape(page, '#oauth-turnstile-failed', '#oauth-pick');
      expect((await page.locator('#oauth-name').inputValue()) === 'newname', 'the name is gone');
      await page.keyboard.press('Escape');
      const left = await page.locator('#oauth-pick').waitFor({ state: 'detached' }).then(() => true, () => false);
      expect(left, 'the next escape does not leave');
    },
    { answers: GUEST }
  ]
};

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = Object.entries(CASES)
      .map(([name, one]) => ({ name: `${engine}: ${name}`, one }))
      .filter(({ name }) => ONLY.test(name));
    await Promise.all(
      Array.from({ length: LANES }, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
          const [path, run, how = {}] = job.one;
          const { context, page } = await open(browser, path, how);
          try {
            await run(page);
            console.log(`PASS  ${job.name}`);
          } catch (e) {
            failed += 1;
            console.log(`FAIL  ${job.name}: ${e.message.split('\n')[0]}`);
            if (SHOTS) {
              mkdirSync(SHOTS, { recursive: true });
              await page.screenshot({ path: join(SHOTS, `${job.name.replace(/\W+/g, '-')}.png`) });
            }
          } finally {
            await context.close();
          }
        }
      })
    );
    await browser.close();
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
