const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINE = process.env.ENGINE || 'chromium';
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 4);
const SHOTS = process.env.SHOTS || '';
const PRINT = process.env.PRINT === '1';
const NOW = Date.parse('2026-12-20T12:00:00Z');
const UID = '00000000-0000-0000-0000-000000000001';
const TABS = ['profile', 'groups', 'security', 'notifications', 'appearance', 'chat', 'voice', 'sidebar'];
const MANAGE = ['about', 'channels', 'roles', 'emotes', 'members', 'timeouts', 'bans', 'automod'];
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const perms = { appearance: true, roles: true, channels: true, kick: true, ban: true, emotes: true, filter: true };
const few = { ...perms, roles: false, ban: false, appearance: false };
const roles = [
  { id: 'r1', name: 'helpers', color: '#3fb950', perms: few, channels: [], cooldown: 5 },
  { id: 'r2', name: 'painters', color: '#bc8cff', perms: { ...few, kick: false }, channels: [], cooldown: 0 }
];
const club = (name, color, more) => ({ name, slug: name, title: name, tag: 100, badge: name.slice(0, 5), color, text_color: null, about: 'a place to talk', icon: null, banner: null, public: true, members: 4, mine: true, primary: false, favorite: false, made_by: 'ann', created_at: 1, score: 1, muted: [], channels: [{ name: 'general', about: 'talk', home: true, can_delete: false, can_edit: true }], ...more });
const groups = [club('garden', '#3fb950', { primary: true }), club('kitchen', '#ff9f43'), club('harbour', '#39d2c0', { favorite: true })];
const members = ['ann', 'mira', 'otto', 'juno'].map((name, i) => ({ name, owner: i === 0, avatar: null, joined: 1700000000000, roles: i === 1 ? [{ id: 'r1', name: 'helpers', color: '#3fb950' }] : [], timeout: null }));
const channels = [
  { name: 'general', about: 'talk', home: true, can_delete: false, can_edit: true, cooldown: 0 },
  { name: 'recipes', about: '', home: false, can_delete: true, can_edit: true, cooldown: 5 },
  { name: 'lounge', about: '', home: false, kind: 'voice', can_delete: true, can_edit: true }
];
const room = { ...groups[0], channels, owner: true, owner_role: 'owner', perms, roles, tab_title: null, member_order: 'name', pins: {}, voice: {}, roster: members, roster_next: null, holders: {}, ban_count: 1, shield: null, join: null, renamed_at: null, badge_changed_at: null };
const paged = (items) => ({ items, next_cursor: null, total: items.length });
const person = (name) => ({ name, bio: 'a few words', verified: true, avatar: null, presence: 'online', followed_at: '2026-12-01T00:00:00Z', mutual: true });
const links = { layout: 'row', size: 'medium', links: [{ kind: 'github', url: 'https://github.com/example', label: 'example' }] };

function answer(p, passkeys, socials) {
  if (p === '/api/me') return { id: UID, name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true };
  if (p === '/api/groups') return groups;
  if (p === '/api/explore') return { yours: groups, discover: [], groups_per_owner: 3 };
  if (p === '/api/groups/garden') return room;
  if (p === '/api/groups/garden/messages') return { general: [] };
  if (p === '/api/groups/garden/members') return { members, next: null };
  if (p === '/api/groups/garden/emotes') return { emotes: [], max: 50, manage: true };
  if (p === '/api/groups/garden/bans') return paged([{ name: 'rude1', avatar: null, reason: 'spam', banned_at: NOW / 1000, by: 'ann' }]);
  if (p === '/api/groups/garden/timeouts') return paged([{ name: 'otto', avatar: null, until: NOW / 1000 + 3600, reason: '', by: 'ann', member: true, created_at: NOW / 1000 }]);
  if (p === '/api/groups/garden/join-requests') return [];
  if (p === '/api/groups/garden/automod') return { enabled: true, mode: 'block', warns_before_timeout: 2, window_minutes: 10, timeout_seconds: 600, warns_before_ban: 3 };
  if (p === '/api/groups/garden/automod/words') return paged([{ word: 'badword', normalized: 'badword', created_at: NOW / 1000 }]);
  if (p.endsWith('/pins')) return { pins: [] };
  if (p === '/api/notifications') return { settings: { follow: true, dm: true, chat: true, mention: true }, items: [] };
  if (p === '/api/oauth/providers') return { providers: ['google', 'discord', 'github'] };
  if (p === '/api/oauth/identities') return { has_password: true, oauth_verified: true, identities: [{ provider: 'github', linked_at: '2026-12-01T00:00:00Z', name: 'example', avatar: null }] };
  if (p === '/api/shield/config') return { enabled: { keys: true, dms: true, media: false, groups: false, unfurl: false, passkeys, link: false, optin: true }, allowed: true, rp_id: 'localhost', moderation_keys: [], limits: {} };
  if (p === '/api/shield/me') return { key: null, history: [], logins: 2 };
  if (p === '/api/shield/passkeys') return { passkeys: [] };
  if (p === '/api/following') return ['mira', 'otto'].map(person);
  if (p === '/api/dms' || p === '/api/search') return [];
  if (p === '/api/news') return { posts: [] };
  if (p === '/api/people') return [];
  if (p === '/api/boards') return { boards: [], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: NOW };
  if (/^\/api\/users\/\w+$/.test(p)) return { ...person(p.split('/').pop()), followers: 3, joined_at: '2026-12-02T00:00:00Z', badge: null, socials };
  return undefined;
}

async function open(browser, { width, height = 844, text = 100, shape = 'bubble', theme = 'dark', manage = false, custom = false, touch = false, socials = links }) {
  const phone = width < 768 || touch;
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: phone ? 2 : 1, isMobile: phone, hasTouch: phone, serviceWorkers: 'block', reducedMotion: 'reduce', colorScheme: theme === 'light' ? 'light' : 'dark' });
  await context.addInitScript(
    ([text, shape, theme, custom]) => {
      delete window.SharedWorker;
      delete window.RTCPeerConnection;
      if (navigator.mediaDevices) {
        const list = ['audioinput', 'audiooutput', 'videoinput'].flatMap((kind) => ['desk', 'headset'].map((label) => ({ kind, deviceId: `${kind}-${label}`, groupId: '', label: `${label} ${kind.slice(0, 5)}` })));
        navigator.mediaDevices.enumerateDevices = async () => list;
      }
      const keep = (key, value) => localStorage.setItem(key, JSON.stringify(value));
      keep('settings.textSize', text);
      keep('settings.shape', shape);
      if (theme !== 'dark' || custom) keep('settings.theme', custom ? { kind: 'custom', background: '#101418', accent: '#6a8dff', text: null } : { kind: 'preset', name: theme });
      keep('settings.userTab.v1', 'profile');
    },
    [text, shape, theme, custom]
  );
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const body = answer(new URL(route.request().url()).pathname, true, socials);
    return route.fulfill({ status: body === undefined ? 404 : 200, contentType: 'application/json', body: JSON.stringify(body ?? { error: 'none' }) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on('pageerror', (e) => e.message.includes('access control checks') || errors.push(e.message));
  await page.clock.setFixedTime(NOW);
  if (manage) {
    await page.goto(`${BASE}/groups/garden?manage`);
    await page.locator('#group-manage, [id^="manage-tab-"]').first().waitFor();
  } else {
    await page.goto(`${BASE}/people`);
    await page.locator('#settings').first().waitFor({ state: 'attached' });
    await page.locator('#settings').first().dispatchEvent('click');
    await page.locator('#user-modal').waitFor();
  }
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  return { context, page, errors };
}

async function show(page, tab, manage) {
  const prefix = manage ? 'manage-' : '';
  await page.locator(`#${prefix}tab-${tab}`).first().dispatchEvent('click');
  await page.waitForFunction((panel) => { const at = document.querySelector(panel); return !!at && (!!at.querySelector('button, input') || at.innerText.trim() !== ''); }, `#${prefix}panel-${tab}`);
  await wait(450);
}

const PRESSED = 'button, a[href], select, [role="slider"], [role="combobox"], [role="option"], label:has(input), input:not([type="file"], [type="radio"], [type="color"], [aria-hidden="true"])';

const measure = (page, panel) =>
  page.evaluate(
    async ([panel, pressed]) => {
      const pane = document.querySelector(panel);
      const shown = (el) => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return r.width > 4 && r.height > 4 && s.visibility !== 'hidden' && !el.closest('[inert], [aria-hidden="true"]') && s.pointerEvents !== 'none';
      };
      const all = [...pane.querySelectorAll(pressed)].filter(shown);
      const parts = all.filter((el) => !(el.matches('label') && all.some((other) => other !== el && el.contains(other) && other.type !== 'checkbox')) && !(el.type === 'checkbox' && el.closest('label')));
      const found = [];
      for (const el of parts) {
        el.scrollIntoView({ block: 'center', behavior: 'instant' });
        const r = el.getBoundingClientRect();
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;
        const inside = (at) => {
          const hit = document.elementFromPoint(x, at);
          return !!hit && (el.contains(hit) || hit.closest('label')?.control === el || !!hit.closest('label')?.contains(el));
        };
        let up = y;
        let down = y;
        while (up > y - 60 && inside(up - 0.5)) up -= 0.5;
        while (down < y + 60 && inside(down + 0.5)) down += 0.5;
        const label = el.id || el.getAttribute('aria-label') || el.textContent.trim().slice(0, 30) || el.tagName;
        found.push({ label, height: Math.round(r.height * 10) / 10, width: Math.round(r.width * 10) / 10, press: Math.round((down - up) * 10) / 10, font: getComputedStyle(el).fontSize });
      }
      pane.scrollTop = 0;
      const box = pane.getBoundingClientRect();
      const wide = [...pane.querySelectorAll('*')]
        .filter((el) => shown(el) && !el.closest('[data-reorder-item] svg, .sr-only') && getComputedStyle(el).position !== 'absolute')
        .filter((el) => el.getBoundingClientRect().right > box.right + 0.5)
        .map((el) => el.id || el.className.toString().slice(0, 60));
      const cut = [...pane.querySelectorAll('span, p, button, label, h3, legend')]
        .filter((el) => shown(el) && el.children.length === 0 && el.textContent.trim() && !el.matches('.sr-only'))
        .filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX === 'hidden')
        .map((el) => el.textContent.trim().slice(0, 40));
      return { found, wide, cut, tall: pane.scrollHeight };
    },
    [panel, PRESSED]
  );

module.exports = { open, show, measure, TABS, MANAGE, BASE };

const SIZES = [
  { width: 390, text: 100, shape: 'bubble', theme: 'dark' },
  { width: 320, text: 100, shape: 'soft', theme: 'dark' },
  { width: 430, text: 100, shape: 'block', theme: 'light' },
  { width: 390, text: 125, shape: 'soft', theme: 'dark' },
  { width: 320, text: 125, shape: 'bubble', theme: 'light' }
];
const HEIGHTS = {
  notifications: { 'friend requests': [46, 50], 'someone mentions you': [46, 50], 'sound-notification-choice': [34, 38], 'sound-notification-preview': [34, 38], 'sound-notification-volume': [28, 30] },
  profile: { 'profile-your-page': [34, 38], 'socials-edit': [34, 38] },
  security: { 'sec-logout': [34, 38], 'sec-unlink-github': [34, 38] },
  chat: { 'show-embeds': [46, 50] },
  voice: { 'voice-input-0': [40, 50], 'voice-test-output': [34, 38], 'voice-mode-activity': [34, 38] },
  roles: { 'role-row-owner': [40, 50], 'role-add': [34, 38] },
  channels: { 'channel-open-general': [40, 50], 'manage-channel-add': [34, 38] },
  bans: { 'bans-unban-rude1': [34, 38] }
};
const FIELD = /search$|^group-(name|badge|about|tab-title)$/;
const KNOWN = /^emote-add$/;

function faults(tab, m, { width, text }) {
  const bad = [];
  if (m.wide.length) bad.push(`wider than the page: ${m.wide.join(', ')}`);
  for (const f of m.found) if (!FIELD.test(f.label) && !KNOWN.test(f.label) && f.press < 39.5 && !(tab === 'groups' && f.press === 0)) bad.push(`${f.label} takes a press over ${f.press}px only`);
  if (text !== 100 || width !== 390) return bad;
  for (const [label, [least, most]] of Object.entries(HEIGHTS[tab] ?? {})) {
    const f = m.found.find((it) => it.label === label || it.label.startsWith(label));
    if (!f) bad.push(`${label} is missing`);
    else if (f.height < least || f.height > most) bad.push(`${label} is ${f.height}px high, not ${least} to ${most}`);
    else if (f.press < (f.height < 40 ? 43.5 : 39.5)) bad.push(`${label} takes a press over ${f.press}px only`);
  }
  if (tab === 'notifications' && m.card > 110) bad.push(`a sound is ${m.card}px high`);
  return bad;
}

const TURNED = [[844, 390], [932, 430]];

const inReach = (page, tab) =>
  page.evaluate((id) => {
    const el = document.querySelector(id);
    const box = el.getBoundingClientRect();
    return [box.top + 1, box.top + box.height / 2, box.bottom - 1].every((y) => el.contains(document.elementFromPoint(box.left + 20, y)));
  }, `#tab-${tab}`);

async function drag(session, x, from, to) {
  const at = (y) => [{ x, y }];
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(from) });
  for (let y = from - 10; y >= to; y -= 10) {
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(y) });
    await wait(16);
  }
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function low(browser, width, height, how) {
  const { context, page, errors } = await open(browser, { width, height, touch: how === 'finger' });
  const bad = [];
  const selected = async (tab, by) => {
    await wait(150);
    if (await page.locator(`#tab-${tab}`).getAttribute('aria-selected') !== 'true') bad.push(`${by} does not pick ${tab}`);
    if (!(await inReach(page, tab))) bad.push(`${tab} is out of sight after ${by}`);
    if (await page.evaluate(() => document.querySelector('#user-modal').scrollTop)) bad.push(`${by} scrolls the window itself`);
  };
  if (await inReach(page, 'advanced')) bad.push('advanced is in reach at once, so nothing is tested');
  if (how === 'keys') {
    await page.keyboard.press('End');
    await selected('advanced', 'the end key');
    await page.keyboard.press('Home');
    await selected('profile', 'the home key');
    await page.keyboard.press('ArrowUp');
    await selected('advanced', 'arrow up');
    await page.locator('#user-modal-close').click();
    await page.locator('#user-modal').waitFor({ state: 'detached' });
    await page.locator('#settings').first().dispatchEvent('click');
    await page.locator('#user-modal').waitFor();
    await selected('advanced', 'opening settings again');
  } else {
    if (how === 'wheel') {
      await page.mouse.move(150, 250);
      await page.mouse.wheel(0, 600);
    } else {
      await page.waitForFunction(() => { const text = document.querySelector('#panel-profile'); return !!text && text.scrollHeight > text.clientHeight; });
      const session = await context.newCDPSession(page);
      await drag(session, 550, 280, 110);
      await wait(500);
      if (!(await page.evaluate(() => document.querySelector('#panel-profile').scrollTop))) bad.push('the finger moves nothing, not even the text beside the tabs');
      await drag(session, 150, 280, 110);
    }
    await wait(500);
    for (const tab of ['sidebar', 'advanced']) if (!(await inReach(page, tab))) bad.push(`${tab} can not be reached`);
    if (!bad.length) {
      const box = await page.locator('#tab-advanced').boundingBox();
      const at = [box.x + box.width / 2, box.y + box.height / 2];
      await (how === 'finger' ? page.touchscreen.tap(...at) : page.mouse.click(...at));
      await selected('advanced', 'a press');
    }
  }
  bad.push(...errors);
  await context.close();
  return bad;
}

async function roomy(browser) {
  const { context, page } = await open(browser, { width: 1280, height: 800 });
  const spare = await page.evaluate(() => {
    const el = document.querySelector('#user-tabs');
    return [el.scrollHeight - el.clientHeight, el.offsetWidth - el.clientWidth, document.querySelector('#user-modal').scrollTop];
  });
  await context.close();
  return spare.some((n) => n !== 0) ? [`the tabs scroll by ${spare[0]}px with a ${spare[1]}px bar where they all fit`] : [];
}

if (require.main === module) {
  (async () => {
    const browser = await playwright[ENGINE].launch(ENGINE === 'chromium' ? { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] } : {});
    const jobs = SIZES.flatMap((size) => [false, true].map((manage) => ({ ...size, manage })));
    let failed = 0;
    await Promise.all(
      Array.from({ length: LANES }, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
          const name = `${job.manage ? 'manage' : 'settings'}-${job.width}-${job.text}-${job.shape}-${job.theme}`;
          if (!ONLY.test(name)) continue;
          const { context, page, errors } = await open(browser, job);
          for (const tab of job.manage ? MANAGE : TABS) {
            if (tab === 'voice' && ENGINE !== 'chromium') continue;
            const panel = `#${job.manage ? 'manage-' : ''}panel-${tab}`;
            await show(page, tab, job.manage);
            const m = await measure(page, panel);
            m.card = await page.evaluate(() => document.querySelector('#sound-notification')?.getBoundingClientRect().height);
            const bad = faults(tab, m, job);
            if (bad.length) failed += 1;
            console.log(`${bad.length ? 'FAIL' : 'PASS'}  ${name} ${tab}${bad.map((it) => `\n      ${it}`).join('')}`);
            if (PRINT) for (const f of m.found) console.log(`      ${f.label.padEnd(34)} ${f.width}x${f.height} press ${f.press} font ${f.font}`);
            if (!SHOTS) continue;
            await page.setViewportSize({ width: job.width, height: Math.min(4000, Math.max(844, m.tall + 60)) });
            await wait(120);
            await page.screenshot({ path: `${SHOTS}/${name}-${tab}.png` });
            await page.setViewportSize({ width: job.width, height: 844 });
          }
          if (!job.manage && job.width === 390 && job.text === 100) {
            await show(page, 'notifications', false);
            await page.locator('#sound-notification-volume').scrollIntoViewIfNeeded();
            const box = await page.locator('#sound-notification-volume').boundingBox();
            await page.touchscreen.tap(box.x + box.width * 0.25, box.y - 6);
            const now = Number(await page.locator('#sound-notification-volume').getAttribute('aria-valuenow'));
            const ok = Math.abs(now - 25) <= 2;
            if (!ok) failed += 1;
            console.log(`${ok ? 'PASS' : 'FAIL'}  a press just above the volume bar moves it: ${now}`);
          }
          if (errors.length) {
            failed += 1;
            console.log(`FAIL  ${name} page errors: ${errors.join('; ')}`);
          }
          await context.close();
        }
      })
    );
    const checks = [
      ...TURNED.flatMap(([width, height]) => ['wheel', 'keys', ...(ENGINE === 'chromium' ? ['finger'] : [])].map((how) => [`turned-${width}x${height}-${how}`, () => low(browser, width, height, how)])),
      ['turned-not-1280x800', () => roomy(browser)]
    ].filter(([name]) => ONLY.test(name));
    await Promise.all(
      Array.from({ length: LANES }, async () => {
        for (let check = checks.shift(); check; check = checks.shift()) {
          const bad = await check[1]().catch((e) => [String(e.message).split('\n')[0]]);
          if (bad.length) failed += 1;
          console.log(`${bad.length ? 'FAIL' : 'PASS'}  ${check[0]}${bad.map((it) => `\n      ${it}`).join('')}`);
        }
      })
    );
    await browser.close();
    console.log(failed ? `${failed} failed` : 'all passed');
    process.exit(failed ? 1 : 0);
  })().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
