const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const NOW = Date.now();
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const WORDS = 'typed before the turn';
const LINK = 'A'.repeat(22);
const TURNS = {
  'phone turned': [{ width: 390, height: 844 }, { width: 844, height: 390 }],
  'window narrowed': [{ width: 1100, height: 700 }, { width: 700, height: 700 }]
};
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const same = (now, want, what) => {
  if (JSON.stringify(now) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(now)} instead of ${JSON.stringify(want)}`);
};

const group = (name) => ({ name, slug: name, title: name, tag: 100, badge: name, color: '#4f8bff', text_color: null, about: 'words', icon: null, banner: null, public: true, members: 3, mine: false, made_by: 'fo3', created_at: 1, score: 1, muted: [], channels: [{ name: 'general', about: 'talk', home: true }] });
const ANSWERS = {
  '/api/me': { renamed_at: null, has_password: true, held: [], oauth_verified: true },
  '/api/boards': { boards: [], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: NOW },
  '/api/board-threads': { boards: [] },
  '/api/news': { posts: [] },
  '/api/feed': { posts: [] },
  '/api/groups/trending': { updated_at: NOW / 1000, groups: [group('club'), group('den')] },
  '/api/explore': { yours: [], discover: [group('club'), group('den')], groups_per_owner: 2 },
  '/api/me/board-filters': { words: [] },
  '/api/notifications': { settings: {}, items: [] },
  '/api/config/turnstile': { enabled: false, siteKey: null },
  '/api/oauth/providers': { providers: [] },
  '/api/errors': [],
  '/api/jannies': [],
  '/api/groups': [],
  '/api/following': [],
  '/api/dms': [],
  '/api/people': [],
  '/api/shield/config': { enabled: { keys: true, dms: true, media: false, groups: false, unfurl: false, passkeys: false, link: true, optin: true }, allowed: true, rp_id: 'localhost', moderation_keys: [], limits: {} },
  '/api/shield/me': { key: { kid: LINK }, history: [], logins: 2 },
  [`/api/shield/links/${LINK}`]: { state: 'joined', via: 2 },
  ...Object.fromEntries(
    ['ann', 'bob'].flatMap((name) => [
      [`/api/users/${name}`, { name, bio: 'words', verified: true, avatar: null, presence: 'online', followers: 0, joined_at: '2026-01-01T00:00:00Z', badge: null, socials: { links: [] } }],
      [`/api/users/${name}/avatar/use`, { avatar: null, custom_avatar: null }],
      [`/api/users/${name}/about-blocks`, { blocks: [], cols: 12, meta: {}, socials: { links: [] }, avatar: null, joined: '2026-01-01T00:00:00Z', followers: 0 }]
    ])
  )
};

async function open(browser, size, path) {
  const context = await browser.newContext({ viewport: size, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    const { createObjectURL, revokeObjectURL } = URL;
    window.heldUrls = new Set();
    URL.createObjectURL = (of) => {
      const url = createObjectURL.call(URL, of);
      window.heldUrls.add(url);
      return url;
    };
    URL.revokeObjectURL = (url) => {
      window.heldUrls.delete(url);
      revokeObjectURL.call(URL, url);
    };
  });
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host && url.protocol !== 'blob:', (route) => route.fulfill({ status: 404, body: '' }));
  const sent = [];
  const server = { name: 'ann', told: 0, face: false };
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const request = route.request();
    const p = new URL(request.url()).pathname;
    const say = (body, status) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    const method = request.method();
    if (method !== 'GET' && p !== '/api/errors') sent.push(`${method} ${p}`);
    if (server.face && p.endsWith('/avatar') && (method === 'GET' || method === 'HEAD')) return route.fulfill({ contentType: 'image/png', body: method === 'GET' ? PNG : '' }).catch(() => undefined);
    if (method === 'HEAD') return route.fulfill({ status: ANSWERS[p] === undefined ? 404 : 200, body: '' }).catch(() => undefined);
    if (method !== 'GET') {
      if (p.endsWith('/presence')) return say({ error: 'the server is busy' }, 400);
      if (p.endsWith('/avatar')) {
        server.face = method === 'PUT';
        return say({ name: server.name, avatar: 7 }, 200);
      }
      return say(p === '/api/shield/links/join' ? { link_id: LINK } : { ok: true }, 200);
    }
    if (p === '/api/me') {
      server.told += 1;
      return say({ ...ANSWERS[p], id: `id-${server.name}`, name: server.name }, 200);
    }
    return say(ANSWERS[p] ?? { error: 'none' }, ANSWERS[p] === undefined ? 404 : 200);
  });
  await context.route(`${BASE}/other-tab`, (route) => route.fulfill({ contentType: 'text/html', body: '<title>other</title>' }));
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (e) => e.message.includes('access control checks') || errors.push(e.message));
  await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  return { context, page, server, sent, errors };
}

async function logInElsewhere({ context, server }, name) {
  const { told } = server;
  const other = await context.newPage();
  await other.goto(`${BASE}/other-tab`);
  server.name = name;
  await other.evaluate(() => localStorage.setItem('login-mark', `${Date.now()}.other ${(localStorage.getItem('login-mark') ?? '0 0').split(' ')[1]}`));
  await other.close();
  for (const end = Date.now() + 8000; Date.now() < end && server.told === told; ) await wait(40);
  if (server.told === told) throw new Error('the page never asked who is logged in');
  await wait(700);
}

const turn = async (page, size) => {
  await page.setViewportSize(size);
  await page.waitForFunction((width) => innerWidth === width, size.width);
  await wait(300);
};
const thereAndBack = async (page, [from, to], check) => {
  await check('before the turn');
  await turn(page, to);
  await check('after one turn');
  await turn(page, from);
  await check('after two turns');
};
const keeps = (page, field, words) => async (when) => {
  same(await page.evaluate((field) => document.querySelector(field)?.value ?? null, field), words, `${field} ${when}`);
};

const form = (page) =>
  page.evaluate(() => {
    const at = document.querySelector('#groups-make');
    return (
      at && {
        open: at.matches('dialog:modal'),
        typed: ['name', 'badge', 'about'].map((id) => at.querySelector(`#groups-make-${id}`).value),
        colours: [at.querySelector('[data-swatch][aria-pressed=true]')?.dataset.swatch, at.querySelector('[data-text-swatch][aria-pressed=true]')?.dataset.textSwatch],
        closed: at.querySelector('#groups-make-private').getAttribute('aria-checked') === 'true',
        pictures: at.querySelectorAll('img[src^="blob:"]').length
      }
    );
  });
const openForm = async (page) => {
  await page.locator('button:visible', { hasText: 'create group' }).first().click();
  await page.locator('#groups-make-name').waitFor();
};
const pick = async (page, kind) => {
  const was = (await form(page)).pictures;
  await page.locator(`#groups-make-${kind}-pick`).setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: PNG });
  await page.locator('#crop-use:not([disabled]):not([aria-disabled=true])').click();
  await page.locator('#crop').waitFor({ state: 'detached' });
  await page.waitForFunction((was) => document.querySelectorAll('#groups-make img[src^="blob:"]').length > was, was);
};

const PROFILES = { 'your profile': { path: '/profile/ann' } };
const pictureWindow = (page) =>
  page.evaluate(() => {
    const at = document.querySelector('#avatar-dialog');
    const picture = at?.querySelector('#avatar-dialog-preview img[src^="blob:"]');
    return (
      at && {
        open: at.matches('dialog:modal'),
        choice: at.querySelector('#avatar-dialog-preview').dataset.choice,
        picture: picture ? [picture.src, picture.complete && picture.naturalWidth > 0] : null,
        saves: !at.querySelector('#avatar-dialog-save').disabled,
        windows: document.querySelectorAll('#avatar-dialog').length
      }
    );
  });
const heldUrls = (page) => page.evaluate(() => window.heldUrls.size);
const openPicture = async (page) => {
  await page.locator('#profile-picture').click();
  await page.locator('#profile-change-picture').click();
  await page.locator('#avatar-dialog').waitFor();
};
const startCrop = async (page) => {
  await page.locator('#avatar-dialog-file').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: PNG });
  await page.locator('#crop-use:not([disabled])').waitFor();
};
const useCrop = async (page) => {
  await page.locator('#crop-use').click();
  await page.locator('#crop').waitFor({ state: 'detached' });
  await wait(300);
};
const cropped = async (page, when) => {
  const now = await pictureWindow(page);
  same(now && { ...now, picture: now.picture?.[1] }, { open: true, choice: 'yours', picture: true, saves: true, windows: 1 }, `the picture window ${when}`);
  return now;
};
const pictureGone = (page) => page.waitForFunction(() => !document.querySelector('#avatar-dialog'));
const onProfiles = (cases) =>
  Object.fromEntries(Object.entries(PROFILES).flatMap(([where, at]) => Object.entries(cases).map(([name, run]) => [`${where}: ${name}`, { ...at, run }])));

const CLOSERS = {
  escape: (page) => page.keyboard.press('Escape'),
  cancel: (page) => page.locator('#groups-make button', { hasText: 'cancel' }).click(),
  back: (page) => page.evaluate(() => history.back())
};
const ASKERS = {
  'your profile': { path: '/profile/ann', link: '#you', dialog: '#avatar-dialog', open: openPicture, file: '#avatar-dialog-file' },
  'the create group window': { path: '/groups', link: 'a[href="/groups"]:visible', dialog: '#groups-make', open: openForm, file: '#groups-make-icon-pick' }
};
const pressTo = async (page, link, path) => {
  await page.locator(link).first().click();
  await page.waitForFunction((path) => location.pathname === path, path);
};
const STEPS = {
  back: async (page, { link, path }) => {
    await pressTo(page, link, path);
    return () => page.evaluate(() => history.back());
  },
  forward: async (page, { link, path }) => {
    await pressTo(page, link, path);
    await pressTo(page, 'a[href="/"]:visible', '/');
    await page.evaluate(() => history.back());
    await page.waitForFunction((path) => location.pathname === path, path);
    return () => page.evaluate(() => history.forward());
  }
};
const SAME_PRESS_MS = 500;
const twoClicks = async (page, spots, gap) => {
  await page.evaluate(() => {
    window.downs = [];
    window.addEventListener('pointerdown', (e) => window.downs.push(e.timeStamp), { capture: true });
  });
  const [first, second] = spots;
  await page.mouse.click(...first);
  await wait(gap);
  await page.mouse.click(...second);
  await wait(700);
  const [from, to] = await page.evaluate(() => window.downs);
  return to - from;
};
const middle = async (page, what) => {
  const box = await page.locator(what).boundingBox();
  return [box.x + box.width / 2, box.y + box.height / 2];
};
const shadeAt = async (page, spot, dialog) => same(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.id, spot), dialog.slice(1), 'what is under the mouse');
const CROP_BUTTONS = { use: '#crop-use', cancel: '#crop-cancel' };
const filled = async (page, { dialog, open, file }) => {
  await open(page);
  if (dialog === '#groups-make') {
    await page.locator('#groups-make-name').fill('recipes');
    await page.locator('#groups-make-about').fill(WORDS);
  }
  await page.locator(file).setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: PNG });
  await page.locator('#crop-use:not([disabled]):not([aria-disabled=true])').waitFor();
  await wait(300);
};
const windowNow = (page, dialog) =>
  page.evaluate((dialog) => {
    const at = document.querySelector(dialog);
    return at && { open: at.matches('dialog:modal'), crop: Boolean(document.querySelector('#crop')), words: [...at.querySelectorAll('input:not([type=file]):not([type=radio])')].map((one) => one.value).filter(Boolean).slice(0, 2), picture: at.querySelector('img[src^="blob:"]') !== null };
  }, dialog);
const PICTURE_CLOSERS = { ...CLOSERS, cancel: (page) => page.locator('#avatar-dialog-cancel').click() };

const CASES = {
  'create group keeps words, pictures and colours': {
    path: '/groups',
    run: async ({ page, sent }, sizes) => {
      await openForm(page);
      await page.locator('#groups-make-name').fill('recipes');
      await page.locator('#groups-make-badge').fill('eat');
      await page.locator('#groups-make-about').fill(WORDS);
      await page.locator('#groups-make [data-swatch]').nth(2).click();
      await page.locator('#groups-make [data-text-swatch]').nth(3).click();
      await page.evaluate(() => document.querySelector('#groups-make-private').click());
      await pick(page, 'icon');
      await pick(page, 'banner');
      await wait(300);
      const want = await form(page);
      same([want.open, want.typed, want.closed], [true, ['recipes', 'eat', WORDS], true], 'the filled form');
      await thereAndBack(page, sizes, async (when) => same(await form(page), want, `the form ${when}`));
      same(sent.filter((one) => one.endsWith('/api/groups')), [], 'groups made by a turn');
      await turn(page, sizes[1]);
      await page.locator('#groups-make-submit').click();
      await page.waitForFunction(() => !document.querySelector('#groups-make'));
      same(sent.filter((one) => one === 'POST /api/groups').length, 1, 'groups made');
    }
  },
  ...Object.fromEntries(
    Object.entries(CLOSERS).map(([way, close]) => [
      `create group closes by ${way} after a turn`,
      {
        path: '/groups',
        run: async ({ page }, sizes) => {
          await openForm(page);
          await page.locator('#groups-make-name').fill('recipes');
          const phone = sizes.find(({ width }) => width < 768);
          await turn(page, sizes[1]);
          if (page.viewportSize().width !== phone.width) await turn(page, phone);
          same((await form(page))?.typed[0], 'recipes', 'the name before it closes');
          await close(page);
          await page.waitForFunction(() => !document.querySelector('#groups-make'));
          same(new URL(page.url()).pathname, '/groups', 'the page under the form');
          await turn(page, sizes[1]);
          await turn(page, sizes[0]);
          same(await form(page), null, 'a closed form after a turn');
          await openForm(page);
          same((await form(page)).typed, ['', '', ''], 'a form opened again');
        }
      }
    ])
  ),
  ...onProfiles({
    'change picture keeps the picked picture': async ({ page, sent }, sizes) => {
      const before = await heldUrls(page);
      await openPicture(page);
      await startCrop(page);
      await useCrop(page);
      const want = await cropped(page, 'before the turn');
      await thereAndBack(page, sizes, async (when) => same(await pictureWindow(page), want, `the picture window ${when}`));
      await turn(page, sizes[1]);
      await page.locator('#avatar-dialog-save').click();
      await pictureGone(page);
      same(sent.filter((one) => one.includes('/avatar')), ['PUT /api/users/ann/avatar'], 'pictures sent');
      same(await heldUrls(page), before, 'object urls still held');
    },
    'the crop step lands in the window': async ({ page }, sizes) => {
      const before = await heldUrls(page);
      await openPicture(page);
      await startCrop(page);
      const cropOver = async (when) => {
        same(await page.evaluate(() => ['#avatar-dialog', '#crop'].map((id) => document.querySelector(id)?.matches('dialog:modal') ?? null)), [true, true], `both windows ${when}`);
        same(await page.evaluate(() => document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest('dialog')?.id), 'crop', `the window on top ${when}`);
      };
      await cropOver('before the turn');
      await turn(page, sizes[1]);
      await cropOver('after one turn');
      await useCrop(page);
      const want = await cropped(page, 'after the crop');
      await turn(page, sizes[0]);
      same(await pictureWindow(page), want, 'the picture window after two turns');
      await page.locator('#avatar-dialog-cancel').click();
      await pictureGone(page);
      same(await heldUrls(page), before, 'object urls still held');
    },
    'phone back leaves the crop step first': async ({ page }, sizes) => {
      const start = page.url();
      await openPicture(page);
      await startCrop(page);
      await turn(page, sizes[1]);
      if (sizes[0].width < 768) await turn(page, sizes[0]);
      await page.evaluate(() => history.back());
      await page.locator('#crop').waitFor({ state: 'detached' });
      await wait(300);
      same((await pictureWindow(page))?.open, true, 'the picture window under the crop step');
      await page.evaluate(() => history.back());
      await pictureGone(page);
      await wait(300);
      same(page.url(), start, 'the page under the windows');
    },
    'the picture window leaves with the account': async (at, sizes) => {
      const { page } = at;
      const before = await heldUrls(page);
      await openPicture(page);
      await startCrop(page);
      await useCrop(page);
      await cropped(page, 'before the turn');
      await turn(page, sizes[1]);
      await logInElsewhere(at, 'ann');
      await cropped(page, 'for the same account');
      await logInElsewhere(at, 'bob');
      same(await pictureWindow(page), null, 'the picture window of another account');
      same(await heldUrls(page), before, 'object urls still held');
      await turn(page, sizes[0]);
      same(await pictureWindow(page), null, 'the picture window of another account after a turn');
    },
    'a status that was not saved still says so': async ({ page }, sizes) => {
      await page.locator('#profile-picture').click();
      await page.locator('#profile-status-dnd').click();
      await page.locator('#profile-status-error').waitFor();
      await thereAndBack(page, sizes, async (when) => same(await page.evaluate(() => document.querySelector('#profile-status-error')?.matches('dialog:modal') ?? null), true, `the notice ${when}`));
      await page.locator('#profile-status-error-ok').click();
      await page.waitForFunction(() => !document.querySelector('#profile-status-error'));
    }
  }),
  ...Object.fromEntries(
    Object.keys(CLOSERS).map((way) => [
      `change picture closes by ${way} after a turn`,
      {
        path: '/profile/ann',
        run: async ({ page }, sizes) => {
          const phone = sizes.find(({ width }) => width < 768);
          await openPicture(page);
          await PICTURE_CLOSERS[way === 'back' && sizes[0] !== phone ? 'escape' : way](page);
          await pictureGone(page);
          same(await page.evaluate(() => document.activeElement?.id), 'profile-picture', 'the focus after closing');
          await wait(300);
          await openPicture(page);
          await startCrop(page);
          await useCrop(page);
          await turn(page, sizes[1]);
          if (page.viewportSize().width !== phone.width) await turn(page, phone);
          await cropped(page, 'before it closes');
          await PICTURE_CLOSERS[way](page);
          await pictureGone(page);
          await wait(300);
          same(new URL(page.url()).pathname, '/profile/ann', 'the page under the window');
          await turn(page, sizes[1]);
          await turn(page, sizes[0]);
          same(await pictureWindow(page), null, 'a closed window after a turn');
          await openPicture(page);
          same((await pictureWindow(page)).picture, null, 'a window opened again');
        }
      }
    ])
  ),
  ...Object.fromEntries(
    Object.entries(ASKERS).flatMap(([where, asker]) =>
      Object.entries(STEPS).map(([way, start]) => [
        `${where}: the crop step leaves with its page by ${way}`,
        {
          path: '/',
          only: 'window narrowed',
          run: async ({ page, sent }) => {
            const step = await start(page, asker);
            await wait(300);
            const before = await heldUrls(page);
            await asker.open(page);
            await page.locator(asker.file).setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: PNG });
            await page.locator('#crop-use:not([disabled])').waitFor();
            await step();
            await page.waitForFunction(() => location.pathname === '/');
            await page.waitForFunction((dialog) => !document.querySelector(dialog), asker.dialog);
            await wait(300);
            same(await page.evaluate(() => [...document.querySelectorAll('dialog[open]')].map((at) => at.id)), [], 'windows over the next page');
            same(await heldUrls(page), before, 'object urls still held');
            same(sent.filter((one) => one.includes('/avatar') || one.includes('/groups')), [], 'pictures sent');
            await pressTo(page, asker.link, asker.path);
          }
        }
      ])
    )
  ),
  ...Object.fromEntries(
    Object.entries(ASKERS).flatMap(([where, asker]) => {
      const { path, dialog } = asker;
      const words = dialog === '#groups-make' ? ['recipes', WORDS] : [];
      return [
        ...Object.entries(CROP_BUTTONS).flatMap(([way, button]) =>
          [30, 150, 400].map((gap) => [
            `${where}: a double click on ${way} in the crop step, ${gap} ms apart, closes only the crop step`,
            {
              path,
              only: 'window narrowed',
              run: async ({ page }) => {
                for (let left = 5; ; left--) {
                  await filled(page, asker);
                  const spot = await middle(page, button);
                  const real = await twoClicks(page, [spot, spot], gap);
                  if (real < SAME_PRESS_MS) {
                    same(await windowNow(page, dialog), { open: true, crop: false, words, picture: way === 'use' }, `the window under it, ${Math.round(real)} ms apart`);
                    await shadeAt(page, spot, dialog);
                    await page.mouse.click(...spot);
                    await page.waitForFunction((dialog) => !document.querySelector(dialog), dialog);
                    return;
                  }
                  if (left === 1) throw new Error(`the second click came ${Math.round(real)} ms after the first`);
                  await page.reload();
                }
              }
            }
          ])
        ),
        [
          `${where}: a quick click elsewhere on the dark area after the crop step closes the window`,
          {
            path,
            only: 'window narrowed',
            run: async ({ page }) => {
              await filled(page, asker);
              await twoClicks(page, [await middle(page, '#crop-cancel'), [60, 60]], 100);
              same(await windowNow(page, dialog), null, 'the window under it');
            }
          }
        ]
      ];
    })
  ),
  'link this phone keeps the code': {
    path: '/link',
    run: async ({ page }, sizes) => {
      await page.locator('#shield-scan-type').click();
      await page.locator('#shield-receive-code').fill('ABCDE-FG');
      await thereAndBack(page, sizes, keeps(page, '#shield-receive-code', 'ABCDE-FG'));
    }
  },
  'link this phone stays connected': {
    path: '/link',
    run: async ({ page, sent }, sizes) => {
      await page.locator('#shield-scan-type').click();
      await page.locator('#shield-receive-code').fill('ABCDE-FGHJK');
      await page.locator('#shield-receive-go').click();
      await page.locator('[data-phase=waiting]').waitFor();
      await thereAndBack(page, sizes, async (when) => same(await page.evaluate(() => document.querySelector('#shield-receive')?.dataset.phase), 'waiting', `the link ${when}`));
      same(sent.filter((one) => one.includes('/shield/links')), ['POST /api/shield/links/join'], 'what a turn sends');
    }
  },
  'admin keeps the typed name': {
    path: '/admin',
    run: async ({ page }, sizes) => {
      await page.locator('#admin-janny-name').fill('fo3');
      await thereAndBack(page, sizes, keeps(page, '#admin-janny-name', 'fo3'));
    }
  },
  'the groups page keeps its search': {
    path: '/groups',
    run: async ({ page }, sizes) => {
      await page.locator('#public a').first().waitFor();
      await page.locator('#groups-search').fill('den');
      await page.waitForFunction(() => document.querySelectorAll('#public li').length === 1);
      await thereAndBack(page, sizes, async (when) => {
        await keeps(page, '#groups-search', 'den')(when);
        same(await page.evaluate(() => [...document.querySelectorAll('#public li a')].map((a) => a.getAttribute('href')).join()), '/groups/den', `found ${when}`);
      });
    }
  },
  'the search of the groups page leaves with the account': {
    path: '/groups',
    run: async (at, [from, to]) => {
      const { page } = at;
      await page.locator('#groups-search').fill('den');
      await turn(page, to);
      await logInElsewhere(at, 'ann');
      await turn(page, from);
      await keeps(page, '#groups-search', 'den')('for the same account');
      await turn(page, to);
      await logInElsewhere(at, 'bob');
      await turn(page, from);
      await keeps(page, '#groups-search', '')('for another account');
    }
  }
};

(async () => {
  const jobs = ENGINES.flatMap((engine) =>
    Object.entries(TURNS).flatMap(([kind, sizes]) =>
      Object.entries(CASES)
        .filter(([, { only }]) => !only || only === kind)
        .map(([name, { path, run }]) => ({ engine, sizes, path, run, name: `${engine}, ${kind}: ${name}` }))
    )
  ).filter((job) => ONLY.test(job.name));
  const browsers = Object.fromEntries(await Promise.all(ENGINES.map(async (engine) => [engine, await playwright[engine].launch()])));
  let failed = 0;
  await Promise.all(
    Array.from({ length: LANES }, async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        let at;
        try {
          at = await open(browsers[job.engine], job.sizes[0], job.path);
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
