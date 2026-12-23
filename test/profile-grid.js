const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const SHOTS = process.env.SHOTS || '';
const UID = '00000000-0000-0000-0000-000000000001';
const PICTURE =
  '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5b3ea6"/><stop offset="1" stop-color="#1fa58c"/></linearGradient></defs><rect width="800" height="600" fill="url(#g)"/><circle cx="560" cy="220" r="120" fill="#ffffff" fill-opacity="0.35"/></svg>';
const block = (over) => ({
  phone: 'full',
  fill: 'none',
  accent: '',
  paint: '',
  ink: '',
  edge: '',
  tint: '',
  from: '',
  to: '',
  font: 'geist',
  align: 'left',
  valign: 'middle',
  pad: 12,
  href: '',
  title: '',
  sub: '',
  md: '',
  file: 0,
  bg: 0,
  ...over
});
const BLOCKS = [
  block({ id: 'hhhhhhhhhh1', kind: 'heading', col: 1, row: 1, w: 16, h: 2, title: 'billy', sub: 'makes slop and streams it' }),
  block({ id: 'iiiiiiiiii1', kind: 'image', col: 1, row: 3, w: 9, h: 7, file: 7 }),
  block({ id: 'tttttttttt1', kind: 'text', col: 10, row: 3, w: 7, h: 4, fill: 'card', md: '**hi.** i build things here.\n\n- rust\n- react\n- late nights' }),
  block({ id: 'tttttttttt2', kind: 'text', col: 10, row: 7, w: 7, h: 3, fill: 'accent', md: 'ask me anything' }),
  block({ id: 'ssssssssss1', kind: 'socials', col: 1, row: 10, w: 16, h: 1, title: 'links' })
];
const OLD = [
  block({ id: 'pppppppppp1', kind: 'panel', col: 1, row: 1, w: 8, h: 5, title: 'my setup', md: 'a desk and a lamp', file: 7, label: 'join', link: 'https://discord.gg/wolf' }),
  block({ id: 'gggggggggg1', kind: 'gallery', col: 9, row: 1, w: 8, h: 5, items: [{ file: 7, label: 'rig', href: '' }, { file: 0, label: 'cat', href: 'https://example.com/' }] }),
  block({ id: 'bbbbbbbbbb1', kind: 'buttons', col: 1, row: 6, w: 5, h: 3, items: [{ file: 0, label: 'twitch', href: 'https://twitch.tv/x' }, { file: 0, label: 'shop', href: 'https://example.com/shop' }] }),
  block({ id: 'cccccccccc1', kind: 'schedule', col: 6, row: 6, w: 6, h: 3, days: ['late', '', 'early', '', '', 'all day', ''] }),
  block({ id: 'kkkkkkkkkk1', kind: 'stats', col: 12, row: 6, w: 5, h: 3 }),
  block({ id: 'qqqqqqqqqq1', kind: 'quote', col: 1, row: 9, w: 8, h: 3, md: 'be kind', sub: 'someone' }),
  block({ id: 'vvvvvvvvvv1', kind: 'clip', col: 9, row: 9, w: 8, h: 5, title: 'a clip', file: 9 }),
  block({ id: 'oooooooooo1', kind: 'sound', col: 1, row: 12, w: 8, h: 2, title: 'a song', file: 8 }),
  block({ id: 'dddddddddd1', kind: 'divider', col: 1, row: 14, w: 16, h: 1, title: 'more' })
];
const SOCIALS = { layout: 'row', size: 'medium', links: [{ kind: 'github', url: 'https://github.com/example', label: '' }] };
const results = [];
async function step(name, fn) {
  const t0 = Date.now();
  try {
    const info = await fn();
    results.push(true);
    console.log('PASS  ' + name.padEnd(62) + ' ' + String(Date.now() - t0).padStart(6) + ' ms  ' + (info || ''));
  } catch (e) {
    results.push(false);
    console.log('FAIL  ' + name.padEnd(62) + ' ' + String(Date.now() - t0).padStart(6) + ' ms\n      ' + e.message);
  }
}
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
async function open(browser, me, viewport, mobile, who = 'billy') {
  const host = new URL(BASE).host;
  const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  await context.routeWebSocket(/.*/, () => {});
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const saved = [];
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    const page = { blocks: who === 'olden' ? OLD : BLOCKS, cols: 16, pcols: 3, followers: 3, joined: '2026-11-02T00:00:00Z', avatar: null, socials: SOCIALS };
    if (p === '/api/me') return me ? json({ id: UID, name: me, renamed_at: null, has_password: true, held: [], oauth_verified: true }) : json(null, 401);
    if (/^\/api\/users\/[a-z]+\/about-file\/7$/.test(p)) return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: PICTURE });
    if (p === `/api/users/${who}/about-blocks` && req.method() === 'GET') return json(page);
    if (p === `/api/users/${who}/about-blocks` && req.method() === 'PUT') {
      const body = req.postDataJSON();
      saved.push(body);
      return json({ ...page, ...body, changed: true });
    }
    if (p === `/api/users/${who}/about-blocks/draft`) return me === who ? json({ ...page, changed: false }) : json(null, 403);
    if (p === `/api/users/${who}/about-blocks/presets`) return json([null, null, null]);
    if (p === '/api/users/billy' && req.method() === 'GET') return json({ name: 'billy', avatar: null, socials: SOCIALS, joined_at: null });
    if (p === '/api/users/billy/socials' && req.method() === 'PUT') {
      const body = req.postDataJSON();
      saved.push({ socials: body });
      return json({ name: 'billy', socials: body });
    }
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (p === '/api/explore') return json({ yours: [], discover: [], groups_per_owner: 3 });
    if (['/api/following', '/api/groups', '/api/search', '/api/dms'].includes(p)) return json([]);
    if (req.method() !== 'GET') return json(null, 403);
    return json(null, 404);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(BASE + `/profile/${who}`, { waitUntil: 'domcontentloaded' });
  await page.locator(`#profile-${who}`).first().waitFor({ state: 'visible', timeout: 20000 });
  await page.waitForTimeout(600);
  return { context, page, saved };
}
const shot = async (page, name) => {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, name + '.png'), fullPage: true });
};
const cells = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('#profile-billy [data-kind]')].map((el) => {
      const r = el.getBoundingClientRect();
      return { kind: el.dataset.kind, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
    })
  );
(async () => {
  const browser = await chromium.launch({ headless: !process.env.HEADED });
  for (const [label, viewport, mobile] of [
    ['desktop', { width: 1280, height: 900 }, false],
    ['390', { width: 390, height: 844 }, true]
  ]) {
    await step(`${label}: a visitor sees the grid read only`, async () => {
      const { context, page } = await open(browser, 'someone', viewport, mobile);
      const list = await cells(page);
      expect(list.length === (mobile ? 4 : 5), `cells ${JSON.stringify(list)}`);
      expect((await page.locator('#profile-billy [data-kind="socials"] a').count()) === (mobile ? 0 : 1), 'the links block is wrong for a visitor');
      expect((await page.locator('#about-edit, #socials-edit, #about-editor').count()) === 0, 'edit controls for a visitor');
      const img = await page.locator('#profile-billy img').first().evaluate((el) => el.complete && el.naturalWidth > 0);
      expect(img, 'image did not load');
      if (label === '390') {
        const xs = new Set(list.map((c) => c.x));
        expect(xs.size === 1, `not one column ${JSON.stringify(list)}`);
        expect(list.every((c, i) => i === 0 || c.y > list[i - 1].y), 'not top to bottom');
        expect(list.every((c) => c.w > (c.kind === 'image' ? 170 : 300)), 'blocks too narrow');
      } else {
        expect(new Set(list.map((c) => c.x)).size > 1, 'desktop lost the grid');
      }
      await shot(page, `profile-grid-${label}-view`);
      await context.close();
      return list.map((c) => `${c.kind}@${c.x},${c.y} ${c.w}x${c.h}`).join(' ');
    });
    await step(`${label}: the owner edits the grid and it saves`, async () => {
      const { context, page, saved } = await open(browser, 'billy', viewport, mobile);
      expect((await page.locator('#socials-edit').count()) === 0, 'links editor still offered');
      await shot(page, `profile-grid-${label}-owner`);
      await page.locator('#about-edit').click();
      await page.locator('#about-editor').waitFor({ state: 'visible' });
      await page.waitForTimeout(800);
      const handles = await page.locator('#about-editor [data-block]').count();
      expect(handles >= 5, `editor blocks ${handles}`);
      await shot(page, `profile-grid-${label}-edit`);
      const add = page.locator('#about-add');
      if (label === '390') expect((await add.count()) === 1, 'no add button on a phone');
      if (await add.count()) {
        await add.first().click();
      } else {
        await page.locator('#about-cell-cursor').focus();
        await page.keyboard.press('Enter');
      }
      {
        await page.waitForTimeout(300);
        const picks = await page.locator('[id^="about-pick-"]').evaluateAll((els) => els.map((e) => e.id));
        expect(picks.some((id) => id.endsWith('text')) && picks.some((id) => id.endsWith('image')), `picker ${picks}`);
        await page.locator('#about-pick-text').first().click();
        await page.waitForTimeout(1800);
        expect(saved.length > 0, 'no draft save after adding text');
        expect(saved.at(-1).blocks.length === BLOCKS.length + 1, `saved ${saved.at(-1).blocks.length} blocks`);
      }
      await context.close();
      return `${handles} blocks in editor, ${saved.length} saves`;
    });
  }
  await step('desktop: every old kind shows read only and survives an owner save', async () => {
    const view = await open(browser, 'someone', { width: 1280, height: 900 }, false, 'olden');
    const kinds = await view.page.$$eval('#profile-olden [data-kind]', (els) => els.map((e) => e.dataset.kind));
    expect(kinds.length === OLD.length, `kinds ${kinds}`);
    const empty = await view.page.$$eval('#profile-olden [data-kind]', (els) => els.filter((e) => e.getBoundingClientRect().height < 8 || !e.textContent.trim() && !e.querySelector('img, video, [style*="background-image"]')).map((e) => e.dataset.kind));
    expect(empty.length === 0, `empty ${empty}`);
    const words = await view.page.locator('#profile-olden').innerText();
    for (const w of ['MY SETUP', 'join', 'rig', 'twitch', 'shop', 'be kind', 'someone', 'a clip', 'a song', 'MORE', 'FOLLOWERS']) expect(words.includes(w), `missing ${w}`);
    const sched = view.page.locator('#profile-olden-cccccccccc1');
    await sched.getByRole('radio', { name: 'we' }).click();
    expect((await sched.innerText()).includes('early'), 'schedule day');
    await view.page.keyboard.press('ArrowRight');
    await view.page.keyboard.press('ArrowRight');
    await view.page.keyboard.press('ArrowRight');
    expect((await sched.innerText()).includes('all day'), 'schedule by keyboard');
    await shot(view.page, 'old-kinds-desktop-view');
    await view.context.close();
    const phone = await open(browser, 'someone', { width: 390, height: 844 }, true, 'olden');
    await shot(phone.page, 'old-kinds-390-view');
    await phone.context.close();
    const { context, page, saved } = await open(browser, 'olden', { width: 1280, height: 900 }, false, 'olden');
    await page.locator('#about-edit').click();
    await page.locator('#about-editor').waitFor({ state: 'visible' });
    await page.waitForTimeout(600);
    await shot(page, 'old-kinds-desktop-edit');
    await page.locator('#about-cell-cursor').focus();
    await page.keyboard.press('Enter');
    await page.locator('#about-pick-text').first().click();
    await page.waitForTimeout(1800);
    const last = saved.filter((x) => x.blocks).at(-1);
    expect(last, 'no save');
    for (const old of OLD) {
      const got = last.blocks.find((b) => b.id === old.id);
      expect(got && got.kind === old.kind, `lost ${old.kind}`);
      for (const k of ['items', 'days', 'label', 'link', 'file', 'md', 'sub', 'title']) {
        if (old[k] !== undefined) expect(JSON.stringify(got[k]) === JSON.stringify(old[k]), `${old.kind}.${k} changed: ${JSON.stringify(got[k])}`);
      }
    }
    await context.close();
    return `${kinds.length} old kinds, ${last.blocks.length} blocks saved`;
  });
  await step('desktop: the owner edits links in settings, profile, links', async () => {
    const { context, page, saved } = await open(browser, 'billy', { width: 1280, height: 900 }, false);
    await page.hover('#user-panel');
    await page.waitForSelector('#user-panel[data-open="true"]', { timeout: 10000 });
    await page.click('#settings');
    await page.waitForSelector('#user-modal[open]', { timeout: 5000 });
    await page.click('#tab-profile');
    await page.waitForSelector('#profile-links a[data-kind="github"]', { timeout: 10000 });
    await page.click('#profile-links a[data-kind="github"]');
    await page.waitForSelector('#leave-site[open]', { timeout: 5000 });
    await page.click('#leave-site-stay');
    await page.waitForSelector('#leave-site', { state: 'detached', timeout: 5000 });
    await page.click('#socials-edit');
    await page.waitForSelector('#socials-editor', { timeout: 5000 });
    await shot(page, 'profile-links-settings-edit');
    await page.click('#socials-add-youtube');
    await page.fill('#socials-url-1', 'youtube.com/@me');
    await page.click('#socials-save');
    await page.waitForSelector('#socials-editor', { state: 'detached', timeout: 5000 });
    const put = saved.find((x) => x.socials);
    expect(put && put.socials.links.length === 2, 'no links save: ' + JSON.stringify(saved));
    await page.waitForSelector('#profile-links a[data-kind="youtube"]', { timeout: 5000 });
    await page.click('#socials-edit');
    await page.click('#socials-remove-0');
    await page.click('#socials-cancel');
    await page.click('#socials-discard-confirm-yes');
    await page.waitForSelector('#socials-editor', { state: 'detached', timeout: 5000 });
    expect((await page.$$('#profile-links a')).length === 2, 'a cancelled edit changed the list');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#user-modal', { state: 'detached', timeout: 5000 }).catch(() => undefined);
    expect((await page.locator('#profile-billy [data-kind="socials"] a[href*="youtube.com/@me"]').count()) === 1, 'the open profile kept the old links');
    await context.close();
    return 'listed, asked before leaving, saved, cancel kept';
  });
  await browser.close();
  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();
