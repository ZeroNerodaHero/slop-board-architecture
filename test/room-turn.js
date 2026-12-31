const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const NOW = Date.parse('2026-12-20T12:00:00Z');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const WORDS = 'typed before the turn';
const TURNS = {
  'phone turned': [{ width: 390, height: 844 }, { width: 844, height: 390 }],
  'window narrowed': [{ width: 1100, height: 700 }, { width: 700, height: 700 }]
};
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const same = (now, want, what) => {
  if (JSON.stringify(now) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(now)} instead of ${JSON.stringify(want)}`);
};

const perms = { appearance: true, roles: true, channels: true, kick: true, ban: true, emotes: true, filter: true };
const group = {
  name: 'club', slug: 'club', title: 'club', tag: 100, badge: 'club', color: '#4f8bff', text_color: null, about: 'words', icon: null, banner: null, public: true, members: 3, mine: true, made_by: 'ann', created_at: 1, score: 1, muted: [],
  channels: [{ name: 'general', about: 'talk', home: true, can_delete: false, can_edit: true }]
};
const members = ['ann', 'fo3', 'pal1'].map((name) => ({ name, owner: name === 'ann', avatar: null, joined: 1700000000, roles: [], timeout: null }));
const room = { ...group, owner: true, owner_role: 'owner', perms, roles: [], favorite: false, tab_title: null, pins: {}, voice: {}, roster: members, roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };
const line = (i) => ({ id: `m${10 + i}`, from: ['fo3', 'pal1'][i % 2], text: `words number ${i}`, verified: true, oauth_verified: false, groups: [], avatar: null, at: NOW + i * 1000, images: [], channel: 'general', reactions: [] });
const said = (i) => ({ id: 100 + i, from: i % 2 ? 'pal1' : 'ann', to: i % 2 ? 'ann' : 'pal1', text: `words number ${i}`, at: NOW + i * 1000, reply: null, images: [] });
const friend = { name: 'pal1', bio: '', verified: true, oauth_verified: false, avatar: null, presence: 'online', following: true, followed_at: '2026-12-01T00:00:00Z', mutual: true };
const person = (name) => ({ name, bio: 'a few words', verified: true, oauth_verified: false, avatar: null, presence: 'online', following: true, followers: 3, joined_at: '2026-12-02T00:00:00Z', badge: null, socials: { layout: 'row', size: 'medium', links: [] } });

function answer(p) {
  if (p === '/api/me') return { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
  if (p === '/api/groups/club') return room;
  if (p === '/api/groups/club/messages') return { general: Array.from({ length: 12 }, (_, i) => line(i)) };
  if (p === '/api/groups/club/members') return { members, next: null };
  if (p === '/api/groups/club/members/pal1') return members[2];
  if (p === '/api/groups/club/members/pal1/messages') return { lines: [], next: null };
  if (p === '/api/groups/club/emotes') return { emotes: [], max: 50, manage: true };
  if (p.endsWith('/pins')) return { pins: [] };
  if (p.endsWith('/before')) return { lines: [], next: null };
  if (p === '/api/groups') return [group];
  if (p === '/api/notifications') return { settings: { follow: true, dm: true, chat: true, mention: true }, items: [] };
  if (p === '/api/following') return [friend];
  if (p === '/api/dms') return [{ ...friend, id: 'd1', last: said(11), unread: 0 }];
  if (p === '/api/dm/pal1') return { name: 'pal1', friends: true, lines: Array.from({ length: 12 }, (_, i) => said(i)) };
  if (p === '/api/news') return { posts: [] };
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p === '/api/boards') return { boards: [], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: NOW };
  if (/^\/api\/users\/\w+$/.test(p)) return person(p.split('/').pop());
  return undefined;
}

async function open(browser, size, path = '/groups/club') {
  const context = await browser.newContext({ viewport: size, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    delete window.AudioContext;
    delete window.webkitAudioContext;
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: async () => ({ getTracks: () => [], getAudioTracks: () => [] }) } });
    window.MediaRecorder = class {
      static isTypeSupported = () => true;
      state = 'inactive';
      mimeType = 'audio/webm';
      start() {
        this.state = 'recording';
      }
      stop() {
        this.state = 'inactive';
        setTimeout(() => {
          this.ondataavailable({ data: new Blob(['sound'], { type: this.mimeType }) });
          this.onstop();
        }, 5);
      }
    };
  });
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const seen = { posted: [] };
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const request = route.request();
    const p = new URL(request.url()).pathname;
    const say = (body, status) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    if (request.method() === 'POST' && p === '/api/chat-images') return say({ id: '00000001-0000-4000-8000-000000000000' }, 201);
    if (request.method() !== 'GET') {
      seen.posted.push([request.method(), p, request.postDataJSON()]);
      return say({ ok: true }, 200);
    }
    const body = answer(p);
    return say(body ?? { error: 'none' }, body === undefined ? 404 : 200);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (e) => e.message.includes('access control checks') || errors.push(e.message));
  await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.locator('#chat-text').waitFor({ state: 'attached' });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await wait(300);
  return { context, page, seen, errors };
}

const isUp = (page, id) => page.evaluate((id) => document.getElementById(id)?.matches('dialog:modal') === true, id);
const valueOf = (page, id) => page.evaluate((id) => document.getElementById(id)?.value ?? null, id);
const click = (page, sel) =>
  page.waitForFunction((sel) => {
    const found = [...document.querySelectorAll(sel)].at(-1);
    found?.click();
    return found !== undefined;
  }, sel);
const turn = async (page, size) => {
  await page.setViewportSize(size);
  await page.waitForFunction((phone) => (document.querySelector('#group-drawer') !== null) === phone, size.width < 768);
  await wait(250);
};
const thereAndBack = async (page, [from, to], check) => {
  await check('before the turn');
  await turn(page, to);
  await check('after one turn');
  await turn(page, from);
  await check('after two turns');
};
const drawer = async (page) => {
  if (page.viewportSize().width < 768) await click(page, '#group-drawer-open');
};
const pal = async (page, action) => {
  await click(page, '#chat-lines [data-line-actions] button[aria-label="more"]');
  await page.getByRole('menuitem', { name: action, exact: true }).click();
};
const holds = (page, id, fields) => async (when) => {
  same(await isUp(page, id), true, `#${id} is open ${when}`);
  for (const [field, words] of Object.entries(fields)) same(await valueOf(page, field), words, `#${field} ${when}`);
};
const closes = async (page, id) => {
  await page.keyboard.press('Escape');
  await page.waitForFunction((id) => !document.getElementById(id), id);
};

const openPrivate = async (page) => {
  if (page.viewportSize().width < 768) {
    await page.locator('#user-drawer-open').click();
    await page.locator('#friend-pal1').click();
  } else {
    await page.locator('#friend-pal1').hover();
    await page.locator('#friend-chat-pal1').click();
  }
  await page.locator('#friend-chat-text').waitFor();
  await wait(400);
};
const cursor = (page, id) =>
  page.evaluate((id) => {
    const box = document.getElementById(id);
    const picked = getSelection();
    return { inBox: document.activeElement === box, words: box.value, from: box.selectionStart, to: box.selectionEnd, backward: picked.anchorNode === picked.focusNode && picked.anchorOffset > picked.focusOffset };
  }, id);
const staysIn = async (page, id, sizes) => {
  const press = async (key, times = 1) => {
    for (let i = 0; i < times; i += 1) await page.keyboard.press(key);
  };
  const is = (words, from, to = from, backward = false) => async (when) => same(await cursor(page, id), { inBox: true, words, from, to, backward }, `the cursor ${when}`);
  await page.locator(`#${id}`).click();
  await page.keyboard.type(WORDS);
  await thereAndBack(page, sizes, is(WORDS, WORDS.length));
  await press('ArrowLeft', 4);
  await thereAndBack(page, sizes, is(WORDS, WORDS.length - 4));
  await turn(page, sizes[1]);
  await page.keyboard.type('big ');
  await turn(page, sizes[0]);
  const longer = 'typed before the big turn';
  await is(longer, longer.length - 4)('after words typed between two turns');
  await press('Shift+ArrowLeft', 4);
  await thereAndBack(page, sizes, is(longer, longer.length - 8, longer.length - 4, true));
  await page.keyboard.type('next ');
  await is('typed before the next turn', 'typed before the next '.length)('after the picked word is typed over');
};
const typesOn = async (page, id, sizes) => {
  const words = 'every letter of this line comes in while the phone turns there and back again';
  await page.locator(`#${id}`).click();
  const typing = page.keyboard.type(words, { delay: 30 });
  for (const size of [sizes[1], sizes[0], sizes[1], sizes[0]]) {
    await wait(300);
    await turn(page, size);
  }
  await typing;
  same(await cursor(page, id), { inBox: true, words, from: words.length, to: words.length, backward: false }, 'words typed through four turns');
};
const staysOut = async (page, id, sizes) => {
  await page.locator(`#${id}`).click();
  await page.keyboard.type(WORDS);
  await page.evaluate(() => document.activeElement.blur());
  await thereAndBack(page, sizes, async (when) => {
    const now = await cursor(page, id);
    same([now.inBox, now.words], [false, WORDS], `a box that was left ${when}`);
  });
};

const CASES = {
  'group manage keeps the words': Object.assign(
    async ({ page }, sizes) => {
      await click(page, '#manage-tab-about');
      await page.locator('#group-about').fill(WORDS);
      await thereAndBack(page, sizes, holds(page, 'group-manage', { 'group-about': WORDS }));
      await closes(page, 'group-manage');
      await turn(page, sizes[1]);
      same(await isUp(page, 'group-manage'), false, 'a closed window comes back with a turn');
    },
    { path: '/groups/club?manage' }
  ),
  'a new channel keeps its name': async ({ page, seen }, sizes) => {
    await drawer(page);
    await click(page, '#group-channel-add');
    await page.locator('#channel-make-name').fill('recipes');
    await page.locator('#channel-make-about').fill(WORDS);
    await thereAndBack(page, sizes, holds(page, 'channel-make', { 'channel-make-name': 'recipes', 'channel-make-about': WORDS }));
    await turn(page, sizes[1]);
    await page.locator('#channel-make-submit').click();
    await page.waitForFunction(() => !document.getElementById('channel-make'));
    same(seen.posted.filter(([, p]) => p.endsWith('/channels')).length, 1, 'channels made');
  },
  'a ban keeps its reason': async ({ page, seen }, sizes) => {
    await pal(page, 'ban');
    await page.locator('#mod-ban-reason').fill(WORDS);
    await thereAndBack(page, sizes, holds(page, 'mod-ban', { 'mod-ban-reason': WORDS }));
    same(seen.posted.filter(([, p]) => p.endsWith('/ban')).length, 0, 'bans sent by a turn');
    await closes(page, 'mod-ban');
  },
  'a timeout keeps its length': async ({ page }, sizes) => {
    await pal(page, 'time out');
    await page.locator('#mod-timeout-1d').click();
    await page.locator('#mod-timeout-reason').fill(WORDS);
    const stays = holds(page, 'mod-timeout', { 'mod-timeout-reason': WORDS });
    await thereAndBack(page, sizes, async (when) => {
      await stays(when);
      same(await page.locator('#mod-timeout-1d').getAttribute('aria-pressed'), 'true', `one day ${when}`);
    });
  },
  'member info stays open': async ({ page }, sizes) => {
    await drawer(page);
    await page.locator('[data-member="pal1"]').hover();
    await page.locator('[data-card-action="info"]').click();
    await page.locator('#member-info').waitFor();
    await thereAndBack(page, sizes, holds(page, 'member-info', {}));
  },
  'share group stays open': async ({ page }, sizes) => {
    await drawer(page);
    await click(page, '#group-share-open');
    await page.locator('#group-share-dialog').waitFor();
    await thereAndBack(page, sizes, holds(page, 'group-share-dialog', {}));
    await closes(page, 'group-share-dialog');
  },
  'leaving asks on': async ({ page, seen }, sizes) => {
    await drawer(page);
    await click(page, '#room-leave');
    await page.locator('#room-leave-confirm').waitFor();
    await thereAndBack(page, sizes, holds(page, 'room-leave-confirm', {}));
    same(seen.posted.filter(([, p]) => p.endsWith('/leave')).length, 0, 'groups left by a turn');
    await closes(page, 'room-leave-confirm');
  },
  'the message box keeps words and a picture': async ({ page }, sizes) => {
    await page.locator('#chat-text').click();
    await page.keyboard.type(WORDS);
    await page.setInputFiles('#chat-picture-file', { name: 'a.png', mimeType: 'image/png', buffer: PNG });
    const read = () => page.evaluate(() => [document.querySelector('#chat-text').textContent || document.querySelector('#chat-text').value, document.querySelectorAll('#chat-picture-panel img').length]);
    await page.locator('#chat-picture-panel img').first().waitFor();
    await page.locator('#chat-text').click();
    const box = await page.locator('#chat-text').elementHandle();
    await thereAndBack(page, sizes, async (when) => {
      same(await read(), [WORDS, 1], `the message box ${when}`);
      same((await cursor(page, 'chat-text')).inBox, true, `the cursor is in the message box ${when}`);
      same(await box.evaluate((el) => el.isConnected), true, `the message box is the same one ${when}`);
    });
  },
  'the cursor stays in the message box': ({ page }, sizes) => staysIn(page, 'chat-text', sizes),
  'words typed through a turn all arrive': ({ page }, sizes) => typesOn(page, 'chat-text', sizes),
  'a message box that was left stays left': ({ page }, sizes) => staysOut(page, 'chat-text', sizes),
  'an open attach menu closes': async ({ page }, sizes) => {
    for (const size of [sizes[1], sizes[0]]) {
      await page.locator('#chat-picture').click();
      await page.locator('#chat-picture-menu').waitFor();
      await turn(page, size);
      same(await page.locator('#chat-picture-menu').count(), 0, 'attach menus open after a turn');
    }
  },
  'private chat: the cursor stays in the message box': async ({ page }, sizes) => {
    await openPrivate(page);
    await staysIn(page, 'friend-chat-text', sizes);
  },
  'private chat: words typed through a turn all arrive': async ({ page }, sizes) => {
    await openPrivate(page);
    await typesOn(page, 'friend-chat-text', sizes);
  },
  'private chat: a message box that was left stays left': async ({ page }, sizes) => {
    await openPrivate(page);
    await staysOut(page, 'friend-chat-text', sizes);
  },
  'a private chat that covers the group takes the cursor': async ({ page }, sizes) => {
    const [wide, narrow] = [...sizes].sort((a, b) => b.width - a.width);
    if (page.viewportSize().width !== wide.width) await turn(page, wide);
    await openPrivate(page);
    await page.locator('#friend-chat-text').waitFor();
    await page.evaluate(() => document.querySelector('#chat-text').focus());
    await page.keyboard.type(WORDS);
    await turn(page, narrow);
    same(await page.evaluate(() => document.activeElement.id), 'friend-chat', 'the cursor under a private chat');
    await turn(page, wide);
    const now = await cursor(page, 'chat-text');
    same([now.inBox, now.words], [false, WORDS], 'the group box after the private chat covered it');
  },
  'a voice message stays': async ({ page }, sizes) => {
    await click(page, '#chat-picture');
    await click(page, '#chat-picture-voice');
    await page.locator('#chat-picture-voice-stop').waitFor();
    await turn(page, sizes[1]);
    await page.locator('#chat-picture-voice-discard').waitFor();
    await turn(page, sizes[0]);
    await page.locator('#chat-picture-voice-discard').waitFor();
  },
  'a microphone that was not allowed yet can be asked for again': async ({ page }, sizes) => {
    await page.evaluate(() => {
      const { mediaDevices } = navigator;
      const { getUserMedia } = mediaDevices;
      mediaDevices.getUserMedia = () => new Promise(() => {});
      window.allowed = () => (mediaDevices.getUserMedia = getUserMedia);
    });
    await click(page, '#chat-picture');
    await click(page, '#chat-picture-voice');
    await wait(200);
    await turn(page, sizes[1]);
    await page.evaluate(() => void window.allowed());
    await click(page, '#chat-picture');
    await click(page, '#chat-picture-voice');
    await page.locator('#chat-picture-voice-stop').waitFor();
  }
};

(async () => {
  const jobs = ENGINES.flatMap((engine) => Object.entries(TURNS).flatMap(([kind, sizes]) => Object.entries(CASES).map(([name, run]) => ({ engine, sizes, run, name: `${engine}, ${kind}: ${name}` })))).filter((job) => ONLY.test(job.name));
  const browsers = Object.fromEntries(await Promise.all(ENGINES.map(async (engine) => [engine, await playwright[engine].launch()])));
  let failed = 0;
  await Promise.all(
    Array.from({ length: LANES }, async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        let at;
        try {
          at = await open(browsers[job.engine], job.sizes[0], job.run.path);
          await job.run(at, job.sizes);
          same(at.errors, [], 'page errors');
          console.log(`PASS  ${job.name}`);
        } catch (e) {
          failed += 1;
          console.log(`FAIL  ${job.name}\n      ${String(e.message).split('\n')[0]}`);
        } finally {
          await at?.context.close();
        }
      }
    })
  );
  await Promise.all(Object.values(browsers).map((browser) => browser.close()));
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
