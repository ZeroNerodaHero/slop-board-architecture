const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const BEFORE = '/before';
const LONG = 'a-channel-with-a-very-long-name';
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const perms = { appearance: true, roles: true, channels: true, kick: true, ban: true, emotes: true, filter: true };
const members = ['ann', 'fo3', 'pal1'].map((name) => ({ name, owner: name === 'ann', avatar: null, joined: 1700000000000, roles: [], timeout: null }));
const group = (title) => ({
  name: 'club', slug: 'club', title, tag: 100, badge: 'club', color: '#4f8bff', text_color: null, about: 'words', icon: null, banner: null, public: true, members: 3, mine: true, made_by: 'ann', created_at: 1, score: 1, muted: [],
  owner: true, owner_role: 'owner', perms, roles: [], favorite: false, tab_title: null, pins: {}, voice: {}, roster: members, roster_next: null, holders: {}, ban_count: 0, shield: null, join: null,
  channels: [
    { name: 'general', about: 'talk', home: true, can_delete: false, can_edit: true },
    { name: LONG, about: '', can_delete: true, can_edit: true },
    { name: 'lounge', about: '', kind: 'voice', can_delete: true, can_edit: true }
  ]
});
const line = (i) => ({ id: `m${10 + i}`, from: ['fo3', 'pal1'][i % 2], text: `words number ${i}`, verified: true, oauth_verified: false, groups: [], avatar: null, at: Date.now() - 9e6 + i * 1000, images: [], channel: 'general', reactions: [] });
function answer(p, me, title) {
  if (p === '/api/me') return me ? { id: '00000000-0000-0000-0000-000000000001', name: me, renamed_at: null, has_password: true, held: [], oauth_verified: true } : { id: null, name: null, renamed_at: null };
  if (p === '/api/groups/club') return group(title);
  if (p === '/api/groups/club/messages') return { general: Array.from({ length: 12 }, (_, i) => line(i)) };
  if (p === '/api/groups/club/members') return { members, next: null };
  if (p.endsWith('/pins')) return { pins: [] };
  if (p.endsWith('/before')) return { lines: [], next: null };
  if (p === '/api/notifications') return { settings: {}, items: [] };
  if (p === '/api/news') return { posts: [] };
  if (p === '/api/oauth/providers') return { providers: [] };
  if (p === '/api/config/turnstile') return { enabled: false, siteKey: null };
  if (p.startsWith('/api/users/')) return { name: me, bio: '', verified: true, avatar: me === 'mia' ? 7 : null, presence: 'online', followers: 0, joined_at: '2026-01-01T00:00:00Z', badge: null, socials: { layout: 'row', size: 'medium', links: [] } };
  if (['/api/groups', '/api/following', '/api/dms', '/api/people'].includes(p)) return [];
  return undefined;
}

async function open(browser, { me = 'ann', path = '/groups/club', width = 390, text = 100, shape = 'square', title = 'game club', still = true } = {}) {
  const { defaultBrowserType, ...phone } = playwright.devices['iPhone 13'];
  const context = await browser.newContext({ ...phone, viewport: { width, height: 760 }, serviceWorkers: 'block', reducedMotion: still ? 'reduce' : 'no-preference' });
  await context.addInitScript(
    ([text, shape]) => {
      delete window.SharedWorker;
      delete window.RTCPeerConnection;
      localStorage.setItem('settings.textSize', JSON.stringify(text));
      localStorage.setItem('settings.shape', JSON.stringify(shape));
    },
    [text, shape]
  );
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const p = new URL(route.request().url()).pathname;
    if (/avatar/.test(p)) return route.fulfill({ contentType: 'image/svg+xml', headers: { 'cache-control': 'max-age=600' }, body: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#d63"/></svg>' });
    const body = answer(p, me, title);
    return route.fulfill({ status: body === undefined ? 404 : 200, contentType: 'application/json', body: JSON.stringify(body ?? { error: 'none' }) }).catch(() => undefined);
  });
  await context.route(`${BASE}${BEFORE}`, (route) => route.fulfill({ contentType: 'text/html', body: '<title>before</title>' }));
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(`${BASE}${BEFORE}`);
  await page.goto(`${BASE}${path}`);
  await page.locator('#group-drawer-open:not([disabled])').waitFor();
  await page.locator('#user-drawer-open').waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await wait(300);
  return page;
}

const opened = (page) => page.evaluate(() => [...document.querySelectorAll('[data-drawer-open]')].map((el) => el.querySelector('[role=dialog]').id).join(' '));
const landed = async (page, why) => {
  const moving = () =>
    page.evaluate(async () => {
      for (let i = 0; i < 2; i += 1) await new Promise(requestAnimationFrame);
      return document.getAnimations().some(({ effect, playState }) => playState !== 'finished' && effect?.target?.matches?.('[data-drawer], [data-drawer] > *'));
    });
  for (const end = Date.now() + 8000; Date.now() < end; ) if (!(await moving())) return;
  throw new Error(`${why}: a drawer never stops moving`);
};
const settles = async (page, want, why) => {
  let now;
  for (let i = 0; i < 40; i += 1) {
    now = await opened(page);
    if (now === want) break;
    await wait(50);
  }
  await wait(250);
  await landed(page, why);
  now = await opened(page);
  expect(now === want, `${why}: "${now}" is open, not "${want}"`);
};
const watchSlide = (page) =>
  page.evaluate(() => {
    const el = document.querySelector('#group-drawer');
    const root = el.closest('[data-drawer]');
    const seen = { frames: [], ran: 0, ended: 0, landed: null, closed: null, hidden: null };
    const stop = new AbortController();
    const left = () => el.getBoundingClientRect().left;
    for (const [type, count] of [['transitionrun', 'ran'], ['transitionend', 'ended']])
      el.addEventListener(type, (e) => (seen[count] += e.target === el && e.propertyName === 'transform' ? 1 : 0), { signal: stop.signal });
    el.addEventListener('transitionend', (e) => {
      if (e.target === el && e.propertyName === 'transform') seen.landed = { left: left(), inSight: getComputedStyle(root).visibility === 'visible' };
    }, { signal: stop.signal });
    const marks = new MutationObserver(() => {
      if (!root.hasAttribute('data-drawer-open')) seen.closed ??= performance.now();
      if (getComputedStyle(root).visibility === 'hidden') seen.hidden ??= performance.now();
    });
    marks.observe(root, { attributes: true });
    let frame;
    const step = () => {
      const run = el.getAnimations().find((one) => one.transitionProperty === 'transform');
      if (getComputedStyle(el).visibility !== 'hidden') seen.frames.push([left(), run ? run.currentTime / run.effect.getTiming().duration : null]);
      frame = requestAnimationFrame(step);
    };
    step();
    window.slideSeen = () => {
      stop.abort();
      marks.disconnect();
      cancelAnimationFrame(frame);
      return { ...seen, end: left() };
    };
    return left();
  });
const slide = (page) => page.evaluate(() => window.slideSeen());
const slides = ({ frames, ran, ended, end, landed }, from, to, way) => {
  const what = `${way}: ${JSON.stringify({ from, to, end, ran, ended, landed, frames })}`;
  const on = to > from ? 1 : -1;
  expect(end === to, `it does not land, ${what}`);
  expect(ran === 1 && ended === 1, `it does not slide once, ${what}`);
  expect(landed.inSight && Math.abs(landed.left - to) < 0.5, `it is out of sight before its slide ends, ${what}`);
  expect(frames.every(([x], i) => (x - (i ? frames[i - 1][0] : from)) * on >= -0.5 && (to - x) * on >= -0.5), `it goes another way, ${what}`);
  expect(frames.every(([x, time]) => time === null || time < 0.1 || time > 0.6 || (Math.abs(x - from) > 1 && Math.abs(x - to) > 1)), `it jumps, ${what}`);
};
const layers = { group: ['#group-drawer-open', 'group-drawer'], you: ['#user-drawer-open', 'user-drawer'] };

async function swipe(page, engine, id, from, to) {
  if (engine === 'chromium') {
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y: 500 }] });
    await touch('touchStart', from);
    for (let i = 1; i <= 6; i += 1) await touch('touchMove', from + ((to - from) * i) / 6);
    await touch('touchEnd');
    return;
  }
  await page.evaluate(
    async ([id, from, to]) => {
      const at = document.getElementById(id);
      const tell = (type, x) => {
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'touches', { value: type === 'touchend' ? [] : [{ clientX: x, clientY: 500, identifier: 1, target: at }] });
        at.dispatchEvent(event);
      };
      tell('touchstart', from);
      for (let i = 1; i <= 6; i += 1) {
        await new Promise(requestAnimationFrame);
        tell('touchmove', from + ((to - from) * i) / 6);
      }
      for (let i = 0; i < 2; i += 1) await new Promise(requestAnimationFrame);
      tell('touchend', to);
    },
    [id, from, to]
  );
}
const CLOSES = {
  dim: (page) => page.touchscreen.tap(380, 400),
  escape: (page) => page.keyboard.press('Escape'),
  back: (page) => page.evaluate(() => history.back()),
  swipe: (page, engine) => swipe(page, engine, 'group-drawer', 320, 40)
};

const head = (page) =>
  page.evaluate(() => {
    const header = document.querySelector('#phone-you').closest('header');
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, y: (r.top + r.bottom) / 2 };
    };
    const buttons = ['#group-drawer-open', '#home', '#pin-sheet-open', '#user-drawer-open'].flatMap((sel) => {
      const el = header.querySelector(sel);
      if (!el) return [];
      const at = box(el);
      const hits = [[at.left + 2, at.y], [at.right - 2, at.y], [(at.left + at.right) / 2, at.top + 2], [(at.left + at.right) / 2, at.y]].every(([x, y]) => el.contains(document.elementFromPoint(x, y)));
      return [{ sel, ...at, hits }];
    });
    const h1 = header.querySelector('h1');
    const [group, channel] = [...h1.querySelectorAll('.truncate')];
    const mark = h1.querySelector('svg, img')?.closest('.rounded-control') ?? h1.querySelector('img');
    const name = (el) => ({ ...box(el), words: el.textContent, cut: el.scrollWidth > el.clientWidth, dots: getComputedStyle(el).textOverflow, leading: parseFloat(getComputedStyle(el).lineHeight) });
    return { header: box(header).height, buttons, h1: box(h1), group: name(group), channel: name(channel), mark: mark && getComputedStyle(mark).display !== 'none' ? box(mark) : null, face: box(document.querySelector('#user-drawer-open canvas, #user-drawer-open img, #user-drawer-open')), wide: document.documentElement.scrollWidth - innerWidth };
  });

const whole = async (page, which) => {
  const clip = await page.evaluate(
    ([which, words]) => {
      const el = document.querySelector('#phone-you').closest('header').querySelectorAll('h1 .truncate')[which];
      el.textContent = words;
      const r = el.closest('header').getBoundingClientRect();
      for (const other of el.closest('header').querySelectorAll('h1 .truncate')) if (other !== el) other.style.visibility = 'hidden';
      const at = el.getBoundingClientRect();
      return { x: at.left, y: r.top, width: at.width, height: r.height - 1 };
    },
    [which, '\u00a0gyÅẾ🎄\u00a0']
  );
  const still = async () => {
    let last = await page.screenshot({ clip });
    for (let i = 0; i < 20; i += 1) {
      await wait(100);
      const next = await page.screenshot({ clip });
      if (next.equals(last)) break;
      last = next;
    }
    return last;
  };
  const cut = await still();
  await page.addStyleTag({ content: 'header h1, header h1 * { overflow: visible !important; }' });
  const bare = await still();
  return cut.equals(bare);
};

const LOOKS = [320, 390, 430].flatMap((width) => ['square', 'bubble'].flatMap((shape) => [100, 125].map((text) => ({ width, shape, text }))));
const TESTS = {
  ...Object.fromEntries(
    LOOKS.map((look) => [
      `the header at ${look.width}, ${look.shape}, ${look.text}`,
      async (start) => {
        for (const more of [{}, { title: 'a group with a very long name that never fits', path: `/groups/club/${LONG}` }, { path: '/groups/club?voice=lounge' }, { me: null }, { me: 'mia' }]) {
          const page = await start({ ...look, ...more });
          const now = await head(page);
          const what = JSON.stringify(more);
          const tall = look.text === 100 ? 61 : 76;
          if (process.env.LIST) console.log(what, JSON.stringify(now));
          expect(Math.abs(now.header - tall) < 0.1, `${what}: the header is ${now.header} high, not ${tall}`);
          expect(now.wide <= 0, `${what}: ${now.wide}px too wide`);
          expect(now.buttons.map((one) => one.sel).join(' ') === (more.path?.includes('voice') ? '#group-drawer-open #home #user-drawer-open' : '#group-drawer-open #home #pin-sheet-open #user-drawer-open'), `${what}: ${now.buttons.map((one) => one.sel)}`);
          for (const [i, one] of now.buttons.entries()) {
            expect(one.hits, `${what}: ${one.sel} is covered`);
            expect((one.width >= 44 && one.height >= 44) || more.me === null, `${what}: ${one.sel} is ${one.width} by ${one.height}`);
            expect(i === 0 || one.left >= now.buttons[i - 1].right - 0.1, `${what}: ${one.sel} lies on ${now.buttons[i - 1]?.sel}`);
            expect(Math.abs(one.y - now.buttons[0].y) < 3, `${what}: ${one.sel} is not on the line`);
          }
          expect(now.h1.left >= now.buttons[0].right && now.h1.right <= now.buttons[1].left, `${what}: the names run into a button`);
          for (const one of [now.group, now.channel]) expect(!one.cut || one.dots === 'ellipsis', `${what}: ${one.words} is cut without dots`);
          expect(now.group.width >= 60 || now.group.words.length < 12, `${what}: the names have ${now.group.width}px`);
          expect(now.channel.y - now.group.y < 19.5 * (look.text / 100), `${what}: the names are ${now.channel.y - now.group.y} apart`);
          if (now.mark) expect(Math.abs(now.mark.y - (now.group.y + now.channel.y) / 2) < 2 && Math.abs(now.mark.y - now.face.y) < 0.6, `${what}: the group picture is at ${now.mark.y}, the names around ${(now.group.y + now.channel.y) / 2}, yours at ${now.face.y}`);
          await page.context().close();
        }
      }
    ])
  ),
  ...Object.fromEntries(
    [100, 125].map((text) => [
      `no letter of the two names is cut at ${text}`,
      async (start) => {
        for (const which of [0, 1]) expect(await whole(await start({ text, width: 430 }), which), `${which ? 'the channel' : 'the group'} name loses a part of a letter`);
      }
    ])
  ),
  'the drawer slides in from the left and out to the left': async (start) => {
    const page = await start({ still: false });
    const starts = await watchSlide(page);
    expect(starts <= -350, `closed it stands at ${starts}`);
    await page.locator('#group-drawer-open').tap();
    await settles(page, 'group-drawer', 'after the press');
    slides(await slide(page), starts, 0, 'in');
    const now = await page.evaluate(() => {
      const el = document.querySelector('#group-drawer');
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, line: getComputedStyle(el).borderRightWidth, other: getComputedStyle(el).borderLeftWidth, parts: ['#group-manage-open', '#group-channel-add', '[id*=voice]', '[id*=member], [id*=roster]'].map((sel) => !!el.querySelector(sel)), words: el.textContent };
    });
    expect(now.left === 0 && Math.abs(now.right - 351) < 0.6 && now.line === '1px' && now.other === '0px', JSON.stringify(now));
    for (const word of ['general', 'lounge', 'fo3', 'pal1']) expect(now.words.includes(word), `no ${word} in the drawer`);
    await watchSlide(page);
    await page.keyboard.press('Escape');
    await settles(page, '', 'after escape');
    slides(await slide(page), 0, starts, 'out');
  },
  'a drawer swiped to the edge is gone at once, with nothing left to slide': async (start, engine) => {
    const page = await start({ still: false });
    await page.locator('#group-drawer-open').tap();
    await settles(page, 'group-drawer', 'after the press');
    await watchSlide(page);
    await swipe(page, engine, 'group-drawer', 385, 15);
    await settles(page, '', 'after the swipe');
    const { ran, closed, hidden } = await slide(page);
    expect(ran === 0 && hidden !== null && hidden - closed < 500, `${ran} slides, gone after ${hidden - closed} ms`);
  },
  'a drawer opened again on its way out stays, and goes at the next close': async (start) => {
    const page = await start({ still: false });
    const inSight = () => page.evaluate(() => getComputedStyle(document.querySelector('#group-drawer')).visibility === 'visible');
    for (const ms of [0, 40, 100, 180]) {
      await page.locator('#group-drawer-open').tap();
      await settles(page, 'group-drawer', 'after the press');
      await page.evaluate(async (ms) => {
        document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        if (ms) await new Promise((done) => setTimeout(done, ms));
        document.querySelector('#group-drawer-open').click();
      }, ms);
      await settles(page, 'group-drawer', `opened again after ${ms} ms`);
      await wait(1200);
      const left = await page.evaluate(() => document.querySelector('#group-drawer').getBoundingClientRect().left);
      expect((await inSight()) && left === 0, `opened again after ${ms} ms it stands at ${left}, in sight: ${await inSight()}`);
      await page.keyboard.press('Escape');
      await settles(page, '', 'after escape');
      expect(!(await inSight()), `opened again after ${ms} ms and closed, it is still in sight`);
      await wait(600);
    }
  },
  ...Object.fromEntries(
    Object.keys(CLOSES).map((how) => [
      `the drawer closes by ${how}, the focus goes back and no step stays`,
      async (start, engine) => {
        const page = await start();
        for (let i = 0; i < 3; i += 1) {
          await page.locator('#chat-input, textarea, [contenteditable=true]').first().focus().catch(() => undefined);
          await page.locator('#group-drawer-open').tap();
          await settles(page, 'group-drawer', 'after the press');
          await CLOSES[how](page, engine);
          await settles(page, '', `after ${how}`);
          const at = await page.evaluate(() => document.activeElement?.id);
          expect(at === 'group-drawer-open', `after ${how} the focus is on ${at || 'nothing'}`);
          expect(await page.evaluate(() => !history.state?.mobileSheet && location.pathname === '/groups/club'), `${how} leaves a step`);
        }
        await page.evaluate(() => history.back());
        await page.waitForURL(`**${BEFORE}`);
      }
    ])
  ),
  ...Object.fromEntries(
    [['group', 'you'], ['you', 'group']].map(([first, second]) => [
      `a press on ${second} while ${first} is closing or open: never both`,
      async (start) => {
        const page = await start({ still: false });
        await page.evaluate(() => {
          window.both = 0;
          const look = () => {
            if (document.querySelectorAll('[data-drawer-open]').length > 1) window.both += 1;
            requestAnimationFrame(look);
          };
          look();
        });
        for (const how of ['Escape', 'back', 'none'])
          for (const ms of how === 'back' ? [60, 120, 260] : [0, 40, 120, 260]) {
            await page.locator(layers[first][0]).tap();
            await settles(page, layers[first][1], `${first} opens`);
            await page.evaluate(
              async ([how, ms, opener]) => {
                if (how === 'Escape') document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
                if (how === 'back') history.back();
                if (ms) await new Promise((done) => setTimeout(done, ms));
                document.querySelector(opener).click();
              },
              [how, ms, layers[second][0]]
            );
            await settles(page, layers[second][1], `${first} left by ${how}, ${second} pressed ${ms} ms later`);
            await page.evaluate(() => history.back());
            await settles(page, '', 'one back');
            expect(await page.evaluate(() => !history.state?.mobileSheet && location.pathname === '/groups/club'), `${how} ${ms}: a step is left`);
          }
        expect((await page.evaluate(() => window.both)) === 0, 'both were open in a frame');
        await page.evaluate(() => history.back());
        await page.waitForURL(`**${BEFORE}`);
      }
    ])
  )
};

(async () => {
  let failed = 0;
  await Promise.all(
    ENGINES.map(async (engine) => {
      const browser = await playwright[engine].launch();
      const jobs = Object.entries(TESTS).filter(([name]) => ONLY.test(name));
      await Promise.all(
        Array.from({ length: LANES }, async () => {
          for (let job = jobs.shift(); job; job = jobs.shift()) {
            const [name, run] = job;
            const pages = [];
            try {
              await run(async (how) => {
                const page = await open(browser, how);
                pages.push(page);
                return page;
              }, engine);
              console.log(`PASS  ${engine}: ${name}`);
            } catch (e) {
              failed += 1;
              console.log(`FAIL  ${engine}: ${name}  ${e.message}`);
              if (process.env.SHOTS && pages.length) await pages.at(-1).screenshot({ path: `${process.env.SHOTS}/${engine}-${name.replace(/\W+/g, '-')}.png` }).catch(() => undefined);
            }
            await Promise.all(pages.map((page) => page.context().close().catch(() => undefined)));
          }
        })
      );
      await browser.close();
    })
  );
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();
