const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ID = '00000000-0000-0000-0000-000000000001';
const ENGINE = process.env.ENGINE || 'chromium';
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 99);
const VIEWS = { computer: { width: 1280, height: 800, phone: false }, phone: { width: 390, height: 844, phone: true } };
const words = (md) => ({
  id: 'tttttttttt1', kind: 'text', col: 1, row: 1, w: 16, h: 4, phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '',
  font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', md, file: 0, bg: 0
});
const frame = { ...words(''), id: 'pppppppppp2', kind: 'image', row: 5 };
const FILL = Array.from({ length: 59 }, (_, i) => ({ ...words(`small ${i}`), id: `ffffffff${String(i).padStart(3, '0')}`, col: 1 + (i % 4) * 4, row: 15 + Math.floor(i / 4) * 2, w: 4, h: 2 }));
const LAST = FILL.at(-1).id;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const same = (got, want, what) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
};
async function until(check, what) {
  for (let i = 0; i < 200; i += 1) {
    if (await check()) return;
    await wait(50);
  }
  throw new Error(`never: ${what}`);
}

function server() {
  const api = { md: 'start', version: 'start0001', at: Date.now(), up: true, heard: true, tried: 0, sent: [], published: [], first: null, shift: 0, held: null, bare: false, read: null, reads: 0, picture: false, upload: null, uploads: 0, live: 'start', refuses: false, refusing: null, why: 'down', said: 'refused', broken: false, between: null, answers: true, late: null, who: { id: ID, name: 'ann' } };
  api.now = () => Date.now() + api.shift;
  api.save = (md, version) => Object.assign(api, { md, version, at: api.now() });
  api.says = () => ({
    blocks: [words(api.md), ...(api.picture ? [frame] : []), ...(api.full ? FILL : [])], cols: 16, pcols: 3, followers: 3, joined: null, avatar: null, socials: { layout: 'row', size: 'medium', links: [] },
    changed: api.md !== api.live, cut: api.cut, ...(api.bare ? {} : { version: api.version, owner: ID, age: api.now() - api.at, now: api.now() })
  });
  api.answer = async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (p === '/api/logout') {
      api.sent.push('log out');
      api.who = { id: null, name: null };
      return json(null);
    }
    if (p === '/api/me') return json({ ...api.who, renamed_at: null, has_password: true, held: [], oauth_verified: true });
    if (p === '/api/users/ann') return json({ name: 'ann', bio: 'words', verified: true, avatar: null, presence: 'online', followers: 3 });
    if (p === '/api/users/ann/about-blocks' && req.method() === 'PUT') {
      api.tried += 1;
      api.asked = req.postDataJSON().blocks;
      if (!api.up) return route.abort();
      if (api.who.name && api.who.name !== decodeURIComponent(req.headers()['x-page-account'] ?? api.who.name)) return json({ error: 'who you post as changed', code: 'post_as_changed' }, 409);
      if (api.broken) await api.refused;
      if (api.broken) return json({ error: api.said, ...api.blames }, api.broken === true ? 400 : api.broken);
      api.first?.();
      api.first = null;
      const { blocks, stamp, over } = req.postDataJSON();
      if (!over.includes(api.version) && stamp !== api.version) {
        api.sent.push('refused');
        return json({ error: 'the draft changed since', code: 'draft_moved', version: api.version, age: api.now() - api.at, now: api.now() }, 409);
      }
      api.save(blocks[0].md, stamp);
      api.block = blocks[0];
      api.sent.push(api.md);
      if (!api.heard) return route.abort();
      const said = api.says();
      await api.held;
      return json(said);
    }
    if (p === '/api/users/ann/about-blocks/publish') {
      api.published.push(req.postDataJSON().blocks[0].md);
      await api.refusing;
      if (api.refuses === 'cut') return route.abort();
      if (api.refuses) return json({ error: api.why }, api.refuses === true ? 503 : api.refuses);
      if (api.who.id !== ID) return json({ error: 'the account changed', code: 'post_as_changed' }, 409);
      api.between?.();
      api.between = null;
      if (api.answers === 'none') return new Promise(() => {});
      const { stamp, over } = req.postDataJSON();
      if (!over.includes(api.version) && stamp !== api.version) {
        api.published.pop();
        return json({ error: 'the draft changed since', code: 'draft_moved', version: api.version, age: api.now() - api.at, now: api.now() }, 409);
      }
      const page = api.published.at(-1);
      const land = () => {
        if (!over.includes(api.version)) return;
        api.live = page;
        api.save(page, stamp);
      };
      if (api.answers === 'late') api.late = land;
      else if (api.answers !== 'never') land();
      return api.answers === true ? json({ ...api.says(), changed: false }) : route.abort();
    }
    if (p === '/api/users/ann/about-blocks/draft') {
      const said = api.says();
      api.reads += 1;
      await api.read;
      return json(said).catch(() => undefined);
    }
    if (p === '/api/users/ann/about-blocks/presets') return json({ slots: [{ blocks: [words('preset')], cols: 16, pcols: 3 }, null, null] });
    if (p === '/api/users/ann/about-file') {
      api.uploads += 1;
      await api.upload;
      return json({ id: 77, type: 'image', src: '' }).catch(() => undefined);
    }
    if (p === '/api/users/ann/about-blocks') return json({ ...api.says(), blocks: [words(api.live), ...(api.picture ? [frame] : [])] });
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (['/api/following', '/api/groups', '/api/dms'].includes(p)) return json([]);
    return json(null, req.method() === 'GET' ? 404 : 403);
  };
  return api;
}

async function browserOf(browser, { width, height, phone }, scale = 1) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, hasTouch: phone, isMobile: phone, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  const host = new URL(BASE).host;
  await context.routeWebSocket(/.*/, () => {});
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const api = server();
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, api.answer);
  const edit = async (page) => {
    await page.locator('#about-edit').click();
    await page.locator('#about-undo').waitFor();
    await wait(700);
  };
  const open = async () => {
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    await page.goto(`${BASE}/profile/ann`, { waitUntil: 'domcontentloaded' });
    await edit(page);
    return page;
  };
  return { context, api, open, edit, phone };
}

async function type(page, text) {
  const field = page.locator('#about-block-modal [contenteditable="true"]').first();
  if (!(await field.isVisible())) await page.locator('#about-editor [data-block]').first().locator('[role="button"]').first().click();
  await field.waitFor();
  await field.evaluate((el) => {
    el.focus();
    getSelection().selectAllChildren(el.lastElementChild ?? el);
    getSelection().collapseToEnd();
  });
  await page.keyboard.type(text);
}

const seen = (page) =>
  page.evaluate(() => ({
    text: (document.querySelector('#about-block-modal [contenteditable="true"]') ?? document.querySelector('#about-editor [data-block]')).innerText.trim(),
    retry: document.querySelector('#about-retry-save') !== null
  }));

const SHARED = { 'the two builds of Dec 23': { key: `about-edit:${ID}:3`, v: 3, more: { out: '0', opened: 'p:start', own: { olderpage: 1 }, reset: false } } };
const OLDER = { 'the key before stamps': { key: `about-kept:${ID}:` }, 'the key of version 2': { key: `about-edit:${ID}:2`, v: 2 } };
const olderCopy = ({ v, more }, ago = 60_000) => JSON.stringify({ v, ...more, by: 'older', at: Date.now() - ago, cols: 16, blocks: [words('older')], base: 'start0000', sent: ['olderpage-1'], whole: ['olderpage-1'], prints: [] });

function older(form) {
  const { key } = form;
  return async ({ api, open }) => {
    const first = await open();
    const copy = olderCopy(form);
    const keep = (page) => page.evaluate(([k, text]) => localStorage.setItem(k, text), [key, copy]);
    await keep(first);
    await type(first, ' newest');
    await until(() => api.md === 'start newest', 'the newest text saved');
    await wait(300);
    await keep(first);
    await first.close();
    api.sent.length = 0;
    for (let visit = 0; visit < 2; visit += 1) {
      const page = await open();
      await wait(300);
      same(await seen(page), { text: 'start newest', retry: false }, 'the next visit shows');
      same(await page.evaluate((k) => localStorage.getItem(k), key), null, 'the older copy left on the device');
      await page.close();
    }
    same(api.sent, [], 'sent by opening');
    const page = await open();
    await type(page, ' more');
    await until(() => api.sent.length > 0, 'typing on saved');
    await until(() => api.md === 'start newest more', 'typing goes on from the newest text');
  };
}

async function manyLetters({ api, open }) {
  const forms = [OLDER['the key before stamps'], SHARED['the two builds of Dec 23']];
  const [morning, december] = forms.map((form, i) => [form.key, olderCopy(form, 60_000 - i)]);
  const keep = (page, copies) => page.evaluate((all) => all.forEach(([key, text]) => localStorage.setItem(key, text)), copies);
  const first = await open();
  await keep(first, [morning, december]);
  const newest = `start ${'abcdefghi '.repeat(6)}end`;
  await type(first, newest.slice(5));
  await until(() => api.md === newest, 'the newest text saved');
  await wait(300);
  await keep(first, [december]);
  await first.close();
  api.sent.length = 0;
  for (let visit = 0; visit < 2; visit += 1) {
    const page = await open();
    await wait(300);
    same(await seen(page), { text: newest, retry: false }, 'the next visit shows');
    await page.close();
  }
  same(api.sent, [], 'sent by opening');
}

function last(form) {
  return async ({ api, open }) => {
    const first = await open();
    api.heard = false;
    await type(first, ' newest');
    await until(() => api.md === 'start newest', 'the newest text landed');
    api.up = false;
    await first.evaluate(([k, text]) => localStorage.setItem(k, text), [form.key, olderCopy(form, 0)]);
    await first.close();
    Object.assign(api, { up: true, heard: true });
    api.sent.length = 0;
    for (let visit = 0; visit < 2; visit += 1) {
      const page = await open();
      await wait(300);
      same(await seen(page), { text: 'older', retry: true }, 'the next visit shows');
      await page.close();
    }
    same([api.sent, api.md], [[], 'start newest'], 'sent without a press');
    const page = await open();
    await type(page, ' more');
    await until(() => api.md === 'older more', 'typing on saves the text typed last');
  };
}

const alone = (form) => async ({ api, open }) => {
  const page = await open();
  await page.evaluate(([k, text]) => localStorage.setItem(k, text), [form.key, olderCopy(form)]);
  await page.close();
  api.save('theirs', 'theirs001');
  for (let visit = 0; visit < 2; visit += 1) {
    const back = await open();
    await wait(300);
    same(await seen(back), { text: 'older', retry: true }, 'a text not saved past shows');
    await back.close();
  }
  same([api.sent, api.md], [[], 'theirs'], 'sent without a press');
};

const pressedOverShown = async ({ api, open, edit }) => {
  let page = await open();
  api.up = false;
  await type(page, ' mine');
  await until(() => api.tried > 0, 'the save sent');
  await page.close();
  api.shift = -60_000;
  api.save('theirs', 'theirs001');
  api.up = true;
  page = await open();
  same(await seen(page), { text: 'start mine', retry: true }, 'the undecided text shows');
  api.up = false;
  const { tried } = api;
  await page.locator('#about-retry-save').click();
  await until(() => api.tried > tried, 'the press sent');
  await wait(300);
  await page.reload({ waitUntil: 'domcontentloaded' });
  api.up = true;
  await edit(page);
  await until(() => api.md === 'start mine', 'the pressed text saved');
  same([await seen(page), await page.locator('#about-newer-draft').count()], [{ text: 'start mine', retry: false }, 0], 'the next visit shows');
};

async function undecided({ api, open }) {
  let page = await open();
  api.up = false;
  await type(page, ' mine');
  await until(() => api.tried > 0, 'the save sent');
  await page.close();
  api.shift = -60_000;
  api.save('theirs', 'theirs001');
  api.up = true;
  for (let visit = 0; visit < 3; visit += 1) {
    page = await open();
    await wait(300);
    same(await seen(page), { text: 'start mine', retry: true }, `visit ${visit + 1} shows`);
    await page.close();
    api.shift = 0;
  }
  same([api.sent, api.md], [[], 'theirs'], 'sent without a press');
  page = await open();
  await page.locator('#about-retry-save').click();
  await until(() => api.md === 'start mine', 'a press saves it');
}

const pressed = (end, later) => async ({ api, open, edit }) => {
  let page = await open();
  api.first = () => api.save('theirs', 'theirs001');
  await type(page, ' mine');
  await until(() => api.sent.includes('refused'), 'the save refused');
  await page.locator('#about-retry-save').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#about-block-modal').waitFor({ state: 'hidden' });
  api.up = false;
  const { tried } = api;
  await page.locator('#about-retry-save').click();
  await until(() => api.tried > tried, 'the press sent');
  await wait(300);
  api.sent.length = 0;
  if (end === 'close') await page.close();
  if (later) api.save('later', 'later0001');
  if (end === 'reload') await page.reload({ waitUntil: 'domcontentloaded' });
  api.up = true;
  if (end === 'reload') await edit(page);
  else page = await open();
  await wait(600);
  const other = later ? 'later' : 'theirs';
  same([await seen(page), api.sent, api.md], [{ text: other, retry: false }, [], other], 'the draft of the other device stays');
  await page.locator('#about-newer-draft', { hasText: 'undo brings yours back' }).waitFor();
  await page.locator('#about-newer-draft-ok').click();
  await page.locator('#about-undo').click();
  await until(() => api.md === 'start mine', 'undo brings the pressed text');
};

const publishAfter = (who, mark) => async ({ api, open }) => {
  const page = await open();
  let answer;
  api.held = new Promise((done) => (answer = done));
  await type(page, ' mine');
  await until(() => api.sent.includes('start mine'), 'the save sent');
  await page.keyboard.press('Escape');
  await page.locator('#about-block-modal').waitFor({ state: 'hidden' });
  await page.locator('#about-done').click();
  await wait(200);
  if (who) api.who = who;
  if (mark) {
    const other = await page.context().newPage();
    await other.goto(`${BASE}/robots.txt`);
    await other.evaluate((change) => {
      const [last, out] = (localStorage.getItem('login-mark') ?? '0 0').split(' ');
      localStorage.setItem('login-mark', change === 'in' ? `${Date.now()}.x ${out}` : `${last} ${Date.now()}.x`);
    }, mark);
  }
  answer();
  if (!who) return until(() => api.published[0] === 'start mine', 'the publish sent');
  await wait(1200);
  same(api.published, [], 'published for another account');
  if (who.name !== 'ann') await page.locator('#about-unsent-notice', { hasText: 'not published' }).waitFor();
};
const publishAfterSaved = (who, why) => async ({ api, open }) => {
  const page = await open();
  await type(page, ' mine');
  await until(() => api.md === 'start mine', 'the words saved');
  await page.keyboard.press('Escape');
  await page.locator('#about-block-modal').waitFor({ state: 'hidden' });
  api.who = who;
  await page.locator('#about-done').click();
  await closed(page);
  await page.locator('#about-unsent-notice').waitFor();
  same((await page.locator('#about-unsent-notice').innerText()).split('\n').map((line) => line.trim()).filter(Boolean), ['not published', why, 'ok'], 'the notice');
  same([api.published, api.live, api.md], [[], 'start', 'start mine'], 'published, public and draft');
};
const typedAfterPublish = async ({ api, open }) => {
  const page = await open();
  let answer;
  api.held = new Promise((done) => (answer = done));
  await type(page, ' mine');
  await until(() => api.sent.length > 0, 'the first save on its way');
  await page.keyboard.press('Escape');
  await page.locator('#about-block-modal').waitFor({ state: 'hidden' });
  await page.locator('#about-done').click();
  await type(page, ' later');
  await wait(200);
  api.held = null;
  answer();
  await until(() => api.md === 'start mine later' && api.sent.at(-1) === api.md, 'the later words saved');
  await wait(300);
  same([api.published, api.live, api.md], [['start mine'], 'start mine', 'start mine later'], 'published, public and draft');
  same([(await seen(page)).text, await page.locator('#about-block-modal').count()], ['start mine later', 1], 'the open block');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('#about-edit').click();
  await page.locator('#about-undo').waitFor();
  same([(await seen(page)).text, await page.locator('#about-done').innerText()], ['start mine later', 'publish'], 'the next visit');
};
const BOB = { id: '00000000-0000-0000-0000-000000000002', name: 'bob' };

const rollout = async ({ api, open }) => {
  api.bare = true;
  const page = await open();
  api.bare = false;
  let answer;
  api.first = () => {
    api.save('theirs', 'theirs001');
    api.reads = 0;
    api.read = new Promise((done) => (answer = done));
  };
  await type(page, ' mine');
  await until(() => api.sent.includes('refused') && api.reads > 0, 'the read after the refused save');
  await page.keyboard.type(' newest');
  await page.evaluate(() => [...document.querySelectorAll('a[href^="/"]')].find((a) => !/profile|about/.test(a.getAttribute('href'))).click());
  await page.locator('#about-undo').waitFor({ state: 'detached' });
  api.read = new Promise(() => {});
  answer();
  await wait(500);
  await page.close();
  api.read = null;
  const back = await open();
  await until(async () => (await seen(back)).text.includes('newest') || api.md.includes('newest'), 'the newest words at the next visit');
  same(api.published, [], 'published');
};

async function logOut(page, phone) {
  await page.keyboard.press('Escape');
  await page.locator('#about-block-modal').waitFor({ state: 'hidden' });
  if (phone) {
    await page.locator('#phone-back').click();
    await page.locator('#user-drawer-open').click();
  } else await page.mouse.move(36, 700);
  await page.locator('#logout').click();
}

const leaves = (outage) => async ({ api, open, phone }) => {
  const page = await open();
  if (outage) {
    api.up = false;
    await type(page, ' last');
    await until(() => api.tried > 4, 'some tries');
    api.up = true;
  } else {
    let answer;
    api.held = new Promise((done) => (answer = done));
    await type(page, ' first');
    await until(() => api.sent.length > 0, 'the first save sent');
    await page.keyboard.type(' last');
    setTimeout(answer, 1500);
  }
  await logOut(page, phone);
  await until(() => api.sent.includes('log out'), 'the log out');
  same(api.sent, outage ? ['start last', 'log out'] : ['start first', 'start first last', 'log out'], 'sent');
  await until(() => page.evaluate(() => !Object.keys(localStorage).some((key) => key.startsWith('about-'))), 'nothing left on the device');
};

const dropPicture = (page) =>
  page.evaluate(async (id) => {
    const canvas = document.createElement('canvas');
    canvas.width = 60;
    canvas.height = 40;
    canvas.getContext('2d').fillRect(0, 0, 60, 40);
    const blob = await new Promise((done) => canvas.toBlob(done, 'image/png'));
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([blob], 'p.png', { type: 'image/png' }));
    const el = document.querySelector(`#about-canvas [data-block="${id}"]`);
    for (const type of ['dragover', 'drop']) el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
  }, frame.id);

const doneThenPreset = async ({ api, open, context }) => {
  api.picture = true;
  const page = await open();
  let answer;
  api.upload = new Promise((done) => (answer = done));
  await dropPicture(page);
  await until(() => api.uploads === 1, 'the upload on its way');
  same(await page.locator('#about-done').innerText(), 'done', 'the button');
  await page.locator('#about-done').click();
  await page.locator('#about-settings').click();
  await page.locator('#about-preset-1').click();
  await until(() => api.md === 'preset', 'the preset saved');
  answer();
  await wait(1500);
  const live = await (await context.newPage()).goto(`${BASE}/robots.txt`).then(() => context.pages().at(-1).evaluate(() => fetch('/api/users/ann/about-blocks').then((said) => said.json())));
  same([api.published, live.blocks[0].md, api.md], [[], 'start', 'preset'], 'published, public and draft');
  await page.locator('#about-settings-done').click();
  same([(await seen(page)).text, await page.locator('#about-done').innerText()], ['preset', 'publish'], 'the editor stays on the preset');
};

const answers = (page) => Promise.race([page.evaluate(() => true), wait(6000).then(() => false)]);

const showAs = (page, state) =>
  page.evaluate((to) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => to });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);

const stuckThenPublish = async ({ api, open }) => {
  api.picture = true;
  const page = await open();
  const hold = (what) => {
    let answer;
    api[what] = new Promise((done) => (answer = done));
    return answer;
  };
  const first = hold('held');
  await type(page, ' one');
  await until(() => api.sent.length === 1, 'the first save on its way');
  const stuck = hold('held');
  await type(page, ' two');
  await showAs(page, 'hidden');
  await until(() => api.sent.length === 2, 'the save of the hidden page on its way');
  await showAs(page, 'visible');
  api.held = null;
  first();
  await until(() => api.sent.length === 3, 'the next save');
  await page.keyboard.press('Escape');
  await page.locator('#about-block-modal').waitFor({ state: 'hidden' });
  const uploaded = hold('upload');
  await dropPicture(page);
  await until(() => api.uploads === 1, 'the upload on its way');
  await page.locator('#about-done').click();
  await type(page, ' three');
  uploaded();
  await wait(800);
  same([await answers(page), api.published], [true, []], 'the page answers while a save is stuck, published');
  stuck();
  await until(() => api.md === 'start one two three' && api.published.length === 1, 'the later words saved');
  await wait(300);
  same((await seen(page)).text, 'start one two three', 'the open block');
  same([api.published, api.live], [['start one two'], 'start one two'], 'published and public');
};

const failedPublishStays = async ({ api, open, phone }) => {
  const page = await open();
  await type(page, ' mine');
  await until(() => api.md === 'start mine', 'the words saved');
  await page.keyboard.press('Escape');
  await page.locator('#about-block-modal').waitFor({ state: 'hidden' });
  const says = () =>
    page.evaluate((small) => {
      const el = document.querySelector(small ? '#about-status-notice' : '#about-draft');
      const box = el?.getBoundingClientRect();
      return box && box.width > 20 && getComputedStyle(el).opacity === '1' && el.textContent.includes('not published') ? 'not published' : (el?.textContent ?? '');
    }, phone);
  api.refuses = true;
  let answer;
  api.held = new Promise((done) => (answer = done));
  await type(page, ' more');
  await until(() => api.md === 'start mine more', 'the next words on their way');
  await page.keyboard.press('Escape');
  await page.locator('#about-block-modal').waitFor({ state: 'hidden' });
  await page.locator('#about-done').click();
  await type(page, ' later');
  await page.keyboard.press('Escape');
  await page.locator('#about-block-modal').waitFor({ state: 'hidden' });
  api.held = null;
  answer();
  await until(async () => (await says()) === 'not published', 'the failure is said');
  await until(() => api.md === 'start mine more later', 'the later words saved');
  for (let i = 0; i < 15; i += 1) {
    same(await says(), 'not published', 'once the later words are saved it says');
    await wait(100);
  }
  same([api.live, await page.locator('#about-done').innerText()], ['start', 'publish'], 'public and the button');
  if (phone) return;
  api.refuses = false;
  await page.locator('#about-done').click();
  await page.locator('#about-undo').waitFor({ state: 'detached' });
  same(api.live, 'start mine more later', 'public after the next press');
};

const failedPress = (after, { plain = false } = {}) => async (at) => {
  const { api, context, open, phone } = at;
  await context.addInitScript(() => {
    const send = window.fetch;
    window.fetch = (...asked) => (asked[1]?.method === 'PUT' && localStorage.getItem('test-cut') ? Promise.reject(new TypeError('cut')) : send(...asked));
  });
  const page = await open();
  const shut = async (on = page) => {
    await on.keyboard.press('Escape');
    await on.locator('#about-block-modal').waitFor({ state: 'hidden' });
    await on.waitForFunction(() => !history.state?.mobileSheet);
  };
  const cut = (on) => page.evaluate((yes) => (yes ? localStorage.setItem('test-cut', '1') : localStorage.removeItem('test-cut')), on);
  const retry = async (on = page, { twice = false } = {}) => {
    await on.evaluate(() => window.addEventListener('click', () => localStorage.removeItem('test-cut'), { capture: true, once: true }));
    const button = on.locator('#about-retry-save');
    const box = await button.boundingBox();
    if (phone) await button.tap();
    else await button.click({ clickCount: twice ? 2 : 1 });
    if (phone && twice) await on.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  };
  const says = (on = page) => on.evaluate(() => document.querySelector('#about-draft')?.textContent ?? '');
  await type(page, ' mine');
  if (plain) await cut(true);
  else await until(() => api.md === 'start mine', 'the words saved');
  await shut();
  if (!plain) {
    await cut(true);
    await page.locator('#about-done').click();
  }
  await page.locator('#about-retry-save').waitFor();
  same([await says(), api.published], ['not saved', []], 'after the press');
  await after({ ...at, page, shut, cut, retry, says });
};
const elsewhere = (api) => () => api.save('theirs', `${'e'.repeat(32)}-1`);
const MOVED = 'not published: the draft changed since';
const refusedPress = (after) => async (at) => {
  const { api, open, phone } = at;
  const page = await open();
  const says = () => page.evaluate(() => document.querySelector('#about-draft')?.textContent ?? '');
  const shut = async () => {
    await page.keyboard.press('Escape');
    await page.locator('#about-block-modal').waitFor({ state: 'hidden' });
    await page.waitForFunction(() => !history.state?.mobileSheet);
  };
  const retry = async () => {
    if (phone) await page.locator('#about-status-notice button', { hasText: 'ok' }).click();
    await page.locator('#about-retry-save').click();
  };
  await type(page, ' mine');
  await until(() => api.md === 'start mine', 'the words saved');
  await shut();
  api.between = elsewhere(api);
  await page.locator('#about-done').click();
  await page.locator('#about-retry-save').waitFor();
  same([await says(), api.published, api.live], [MOVED, [], 'start'], 'after the press');
  await after({ ...at, page, says, shut, retry });
};
const closed = (page) => page.locator('#about-undo').waitFor({ state: 'detached' });

const retryPublishes = failedPress(async ({ api, page, shut, retry, phone }) => {
  await type(page, ' edited');
  await shut();
  let answer;
  api.held = new Promise((done) => (answer = done));
  await retry();
  await until(() => api.md === 'start mine edited', 'the save of the retry on its way');
  same(await page.locator('#about-done').evaluate((el, small) => [el.disabled, small ? el.getAttribute('aria-label') : el.innerText], phone), [true, 'publishing…'], 'the button');
  await type(page, ' later');
  api.held = null;
  answer();
  await until(() => api.md === 'start mine edited later', 'the later words saved');
  await wait(300);
  same((await seen(page)).text, 'start mine edited later', 'the open block');
  same([api.published, api.live], [['start mine edited'], 'start mine edited'], 'published and public');
});
const retryTwice = failedPress(async ({ api, page, retry }) => {
  await retry(page, { twice: true });
  await closed(page);
  await wait(800);
  same([api.published, api.live], [['start mine'], 'start mine'], 'published and public');
});
const retryFails = failedPress(async ({ api, page, retry, says }) => {
  api.refuses = true;
  await retry();
  await until(async () => (await says()).startsWith('not published: '), 'the reason');
  same([(await says()).length > 'not published: '.length, api.live, api.md, await page.locator('#about-done').innerText()], [true, 'start', 'start mine', 'publish'], 'the reason, public, draft and the button');
});
const givesWay = async ({ api, page }) => {
  const notice = page.locator('#about-newer-draft');
  await notice.waitFor();
  await wait(500);
  same([(await notice.textContent()).includes('undo brings yours back'), api.md, api.live, api.published, await page.locator('#about-status-notice').count()], [true, 'theirs', 'start', [], 0], 'undo in the notice, draft, public, publishes and other sheets');
  await page.locator('#about-newer-draft-ok').click();
  await notice.waitFor({ state: 'detached' });
  await page.locator('#about-undo').click();
  await until(() => api.md === 'start mine', 'undo saves the own words');
  await wait(500);
};
const refusedRetry = refusedPress(async (at) => {
  const { api, page, retry } = at;
  await retry();
  await givesWay(at);
  await page.locator('#about-done').click();
  await closed(page);
  await wait(500);
  same([api.published, api.live, api.md], [['start mine'], 'start mine', 'start mine'], 'published, public and draft');
});
const refusedTwice = refusedPress(async (at) => {
  const { api, page, retry, says, phone } = at;
  await retry();
  await givesWay(at);
  api.between = elsewhere(api);
  await page.locator('#about-done').click();
  await until(async () => (await says()) === MOVED && (await page.locator('#about-retry-save').count()) === 1, 'the reason again');
  same([api.published, api.live, await page.locator('#about-status-notice').count()], [[], 'start', phone ? 1 : 0], 'published, public and sheets');
  await retry();
  await givesWay(at);
  await page.locator('#about-done').click();
  await closed(page);
  same([api.published, api.live], [['start mine'], 'start mine'], 'published and public');
});
const refusedReload = refusedPress(async ({ api, page, edit }) => {
  await page.reload({ waitUntil: 'domcontentloaded' });
  await edit(page);
  await wait(500);
  if (await page.locator('#about-retry-save').count()) await page.locator('#about-retry-save').click();
  await wait(1500);
  same([api.published, api.live], [[], 'start'], 'published and public');
});
const unheardPress = (answers, after) => async (at) => {
  const { api, open } = at;
  const page = await open();
  const says = () => page.evaluate(() => document.querySelector('#about-draft')?.textContent ?? '');
  await type(page, ' mine');
  await until(() => api.md === 'start mine', 'the words saved');
  await page.keyboard.press('Escape');
  await page.locator('#about-block-modal').waitFor({ state: 'hidden' });
  await page.waitForFunction(() => !history.state?.mobileSheet);
  api.answers = answers;
  await page.locator('#about-done').click();
  await until(() => api.published.length === 1, 'the publish sent');
  if (answers !== 'lost') await until(async () => (await says()).startsWith('not published: '), 'the words');
  await after({ ...at, page, says });
};
const lostAnswer = unheardPress('lost', async ({ api, page }) => {
  await closed(page);
  same([api.published, api.live], [['start mine'], 'start mine'], 'published and public');
});
const landsLate = unheardPress('late', async ({ api, page, says, phone }) => {
  await wait(600);
  same([(await says()).startsWith('not published: '), await page.locator('#about-status-notice').count(), api.live], [true, phone ? 1 : 0, 'start'], 'the words, sheets and public');
  api.late();
  await until(async () => (await page.locator('#about-done').innerText()) === 'done', 'the button says done');
  same([await says(), await page.locator('#about-status-notice').count(), api.published.length], ['', 0, 1], 'the words, sheets and publishes');
});
const landsLateThenWords = unheardPress('late', async ({ api, page, says }) => {
  api.late();
  await type(page, ' later');
  await until(() => api.md === 'start mine later', 'the later words saved');
  await until(async () => (await says()) === 'draft', 'the words are gone');
  same([api.live, await page.locator('#about-done').innerText(), api.published.length], ['start mine', 'publish', 1], 'public, the button and publishes');
});
const neverLands = unheardPress('never', async ({ api, page, says, phone }) => {
  const stays = async () => {
    for (let i = 0; i < 15; i += 1) {
      same([(await says()).startsWith('not published: '), await page.locator('#about-status-notice').count()], [true, phone ? 1 : 0], 'the words and sheets');
      await wait(100);
    }
  };
  await stays();
  if (!phone) {
    await type(page, ' later');
    await until(() => api.md === 'start mine later', 'the later words saved');
    await stays();
  }
  same([api.live, api.published.length], ['start', 1], 'public and publishes');
});
const noAnswer = async ({ api, open }) => {
  const page = await open();
  await type(page, ' mine');
  await until(() => api.md === 'start mine', 'the words saved');
  await page.keyboard.press('Escape');
  await page.locator('#about-block-modal').waitFor({ state: 'hidden' });
  api.answers = 'none';
  await page.locator('#about-done').click();
  await page.waitForFunction(() => document.querySelector('#about-draft')?.textContent.startsWith('not published: '), null, { timeout: 40000 });
  same(await page.locator('#about-draft').textContent(), 'not published: no answer', 'the words');
};
const staysWhole = async (page) => {
  const other = await page.context().newPage();
  await other.goto(`${BASE}/robots.txt`);
  const cuts = [];
  for (const shape of ['block', 'bubble'])
    for (const size of [100, 125]) {
      await other.evaluate(([round, text]) => {
        localStorage.setItem('settings.shape', JSON.stringify(round));
        localStorage.setItem('settings.textSize', text);
      }, [shape, String(size)]);
      await until(() => page.evaluate((text) => Math.round(parseFloat(getComputedStyle(document.documentElement).fontSize)) === (16 * text) / 100, size), `text at ${size}`);
      for (const width of [768, 775, 776, 784, 800, 900, 960, 961, 1024, 1280]) {
        if (width === 768 && ENGINE === 'webkit' && process.platform === 'linux') continue;
        await page.setViewportSize({ width, height: 800 });
        await wait(60);
        await page.waitForFunction(() => document.querySelector('#about-draft').getBoundingClientRect().width > 1, null, { timeout: 3000 }).catch(() => undefined);
        const seen = await page.evaluate(() => {
          const el = document.querySelector('#about-draft');
          const range = document.createRange();
          range.selectNodeContents(el);
          return { text: el.textContent, room: el.getBoundingClientRect().width, words: range.getBoundingClientRect().width, cut: el.scrollWidth > el.clientWidth, phoneBar: document.querySelector('#about-more') !== null };
        });
        if (process.env.SAYS) console.log(`NOTE ${shape} ${size} ${width}: ${seen.words.toFixed(1)} of ${seen.room.toFixed(1)}`);
        if (seen.text !== 'not published' || seen.cut || seen.words > seen.room + 0.01) cuts.push([shape, size, width, seen]);
      }
    }
  same(cuts, [], 'the words are whole');
  await other.close();
};
const noSheet = async (page) => same(await page.locator('#about-status-notice').count(), 0, 'sheets');
const places = (page) =>
  page.evaluate(() =>
    ['#phone-profile-bar', '#phone-back', '#about-undo', '#about-more', '#about-done, #about-retry-save', '#about-save-preset', '#about-canvas', '#about-canvas [data-block]'].map((what) => {
      const r = document.querySelector(what).getBoundingClientRect();
      return [what, r.x, r.y, r.width, r.height].join(' ');
    })
  );
const strip = (page) =>
  page.evaluate(() => {
    const el = document.querySelector('#about-not-published');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const bar = document.querySelector('#phone-profile-bar').getBoundingClientRect();
    const grid = document.querySelector('#about-canvas').getBoundingClientRect();
    return { text: el.textContent, near: r.top - bar.bottom <= 2, whole: el.checkVisibility() && r.left >= 0 && r.right <= innerWidth && el.scrollWidth <= el.clientWidth + 1, free: el.parentElement.getBoundingClientRect().bottom <= grid.top };
  });
const landsAlone = failedPress(async ({ api, page, cut, says, phone }) => {
  const before = phone && (await places(page));
  api.sent.length = 0;
  await cut(false);
  await until(() => api.sent.length > 0, 'the page saved by itself');
  await until(async () => (await says()) === 'not published', 'the words');
  await wait(1500);
  same([api.published, await says(), await page.locator('#about-done').innerText()], [[], 'not published', 'publish'], 'published, the words and the button');
  await noSheet(page);
  if (phone) {
    same(await strip(page), { text: 'not published', near: true, whole: true, free: true }, 'the words under the bar');
    same(await places(page), before, 'places in the bar and on the page');
  } else {
    await page.locator('#about-draft').hover();
    await page.locator('[role="tooltip"]', { hasText: 'not published' }).waitFor();
    same(await page.locator('[role="tooltip"]').allInnerTexts(), ['not published'], 'the tooltip');
    await staysWhole(page);
  }
  await page.locator('#about-done').click();
  await closed(page);
  same(api.published, ['start mine'], 'published by the next press');
});
const nextTap = (taps, { inPreview = false, onRetry = false } = {}) => async ({ api, open }) => {
  const page = await open();
  await type(page, ' mine');
  await until(() => api.md === 'start mine', 'the words saved');
  await page.keyboard.press('Escape');
  await page.locator('#about-block-modal').waitFor({ state: 'hidden' });
  await page.waitForFunction(() => !history.state?.mobileSheet);
  if (inPreview) {
    await page.locator('#about-more').click();
    await page.locator('#about-preview').click();
  }
  const button = inPreview ? '#about-preview-publish' : '#about-done, #about-retry-save';
  const box = await page.locator(button).boundingBox();
  const tap = () => page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  const reads = (word) => page.waitForFunction(([at, want]) => document.querySelector(at)?.innerText === want, [button, word], { polling: 'raf' });
  api.broken = 500;
  await tap();
  await reads('retry');
  api.broken = false;
  if (!onRetry) {
    await reads('publish');
    same([api.published, await page.locator(button).getAttribute('aria-disabled')], [[], inPreview ? 'false' : null], 'published without a tap, and the button is off');
  }
  for (let i = 0; i < taps; i += 1) await tap();
  await closed(page);
  await wait(300);
  same([api.published, api.live], [['start mine'], 'start mine'], 'published and public');
};
const landsInPreview = async ({ api, open, phone }) => {
  const page = await open();
  await type(page, ' mine');
  await until(() => api.md === 'start mine', 'the words saved');
  await page.keyboard.press('Escape');
  await page.locator('#about-block-modal').waitFor({ state: 'hidden' });
  await page.waitForFunction(() => !history.state?.mobileSheet);
  if (phone) await page.locator('#about-more').click();
  await page.locator('#about-preview').click();
  const publish = page.locator('#about-preview-publish');
  await publish.waitFor();
  const reads = () =>
    page.evaluate(() => {
      const el = document.querySelector('#about-preview-note');
      const r = el?.getBoundingClientRect();
      const words = document.createRange();
      words.selectNodeContents(el);
      return r?.width && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) && words.getBoundingClientRect().width <= r.width + 0.01 ? el.textContent : '';
    });
  api.broken = 500;
  await publish.click();
  await until(async () => (await publish.innerText()) === 'retry', 'retry');
  api.broken = false;
  await until(async () => (await publish.innerText()) === 'publish', 'the page saved by itself');
  await wait(1200);
  same([await reads(), api.published, await page.locator('#about-status-notice').count()], ['not published', [], 0], 'the whole words in the preview, published and sheets');
  await publish.click();
  await closed(page);
  same([api.published, api.live], [['start mine'], 'start mine'], 'published and public after the next press');
};
const clearOfBar = async (page, clip) => {
  const drawnWith = async (content) => {
    const style = await page.addStyleTag({ content });
    const picture = await page.screenshot({ clip });
    await style.evaluate((el) => el.remove());
    return picture.toString('base64');
  };
  const loud = await drawnWith('#about-block-dock, #about-block-dock * { background: #f0f !important; color: #f0f !important; }');
  const free = await drawnWith('#about-block-dock { visibility: hidden !important; }');
  return page.evaluate(async (pictures) => {
    const [a, b] = await Promise.all(
      pictures.map(async (picture) => {
        const image = new Image();
        image.src = `data:image/png;base64,${picture}`;
        await image.decode();
        const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
        const pen = canvas.getContext('2d');
        pen.drawImage(image, 0, 0);
        return pen.getImageData(0, 0, image.width, image.height).data;
      })
    );
    return a.length === b.length && a.every((value, i) => Math.abs(value - b[i]) <= 2);
  }, [loud, free]);
};
const turnedAfterRefusal = async ({ api, open, phone }) => {
  const page = await open();
  await type(page, ' mine');
  await until(() => api.md === 'start mine', 'the words saved');
  await page.keyboard.press('Escape');
  await page.locator('#about-block-modal').waitFor({ state: 'hidden' });
  await page.waitForFunction(() => !history.state?.mobileSheet);
  const bar = () => page.evaluate(() => (document.querySelector('#about-draft')?.getBoundingClientRect().width > 5 ? document.querySelector('#about-draft').textContent : ''));
  const sheet = () => page.evaluate(() => (document.querySelector('#about-status-notice')?.open ? document.querySelector('#about-status-notice').innerText.replace(/\s+/g, ' ') : ''));
  const reads = async (small, when) => {
    await until(async () => (small ? /not published down/.test(await sheet()) : (await bar()) === 'not published: down' && !(await sheet())), `the reason ${when}`);
    await wait(400);
    same([/not published down/.test(await sheet()), !small && (await bar()) === 'not published: down'], [small, !small], `the sheet and the bar ${when}`);
    if (small) {
      const ok = await page.locator('#about-status-notice button', { hasText: 'ok' }).boundingBox();
      same(await clearOfBar(page, ok), true, `ok is not under the block's bar ${when}`);
    }
  };
  const turn = (small) => page.setViewportSize(small ? { width: 390, height: 844 } : { width: 844, height: 390 });
  api.refuses = true;
  await page.locator('#about-done').click();
  await reads(phone, 'after the press');
  for (const small of [!phone, phone, !phone]) {
    await turn(small);
    await reads(small, `after a turn to ${small ? 'the phone' : 'the wide'} layout`);
  }
  if (phone) {
    await turn(true);
    await reads(true, 'back on the phone');
  }
  await page.locator('#about-status-notice button', { hasText: 'ok' }).click();
  await page.locator('#about-status-notice').waitFor({ state: 'detached' });
  await turn(false);
  await wait(600);
  same([await bar(), await sheet()], ['not published: down', ''], 'the words after ok, on the wide layout');
  await turn(true);
  for (const end = Date.now() + 3500; Date.now() < end; await wait(100)) same(await sheet(), '', 'the closed reason after a turn back');
  same(await told(page), { sheet: '', strip: 'not published', bar: 'not published' }, 'the words after ok, back on the phone');
};
const cropOpens = async (page) => {
  const picture = await page.evaluate(() => Object.assign(document.createElement('canvas'), { width: 600, height: 400 }).toDataURL('image/png').split(',')[1]);
  const { x, y, width, height } = await page.locator('#about-canvas').boundingBox();
  await page.mouse.click(x + width * 0.3, y + height * 0.7);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#about-pick-image').click()]);
  await chooser.setFiles({ name: 'a.png', mimeType: 'image/png', buffer: Buffer.from(picture, 'base64') });
  await page.locator('#crop-use:not([disabled])').waitFor();
};
const cropSwapped = async (page) => {
  const picture = await page.evaluate(() => Object.assign(document.createElement('canvas'), { width: 400, height: 600 }).toDataURL('image/png').split(',')[1]);
  await page.locator('#crop').evaluate((el) => el.setAttribute('data-first', ''));
  await page.locator('#crop-file').setInputFiles({ name: 'b.png', mimeType: 'image/png', buffer: Buffer.from(picture, 'base64') });
  await page.locator('#crop:not([data-first]) #crop-use:not([disabled])').waitFor();
};
const settingsOver = async (page) => {
  await page.locator('#notifications-panel button[aria-label*=settings]').click();
  await page.locator('#user-modal').waitFor();
};
const WIDE = { width: 844, height: 390 };
const turnedUnderSheet = ({ press, sheet, buttons, sideways = '', side = WIDE, then, later = buttons, leave = (page) => page.locator(buttons[0]).click() }) => async ({ api, open }) => {
  const page = await open();
  await type(page, ' mine');
  await until(() => api.md === 'start mine', 'the words saved');
  await page.keyboard.press('Escape');
  await page.locator('#about-block-modal').waitFor({ state: 'hidden' });
  await page.waitForFunction(() => !history.state?.mobileSheet);
  const onTop = (at) =>
    page.evaluate((what) => {
      const el = document.querySelector(what);
      if (!el) return null;
      const { x, y, width, height } = el.getBoundingClientRect();
      return [0.2, 0.5, 0.8].map((down) => el.contains(document.elementFromPoint(x + width / 2, y + height * down)));
    }, at);
  const whole = [true, true, true];
  const dockThere = async (when) => {
    await until(async () => (await page.locator('#about-block-dock').count()) === 1, `the bar of the block ${when}`);
    same(await onTop('#about-delete'), whole, `delete in the bar of the block can be pressed ${when}`);
  };
  const pressable = async (when, all = buttons) => {
    for (const button of all) {
      same(await onTop(button), whole, `${button} can be pressed ${when}`);
      same(await clearOfBar(page, await page.locator(button).boundingBox()), true, `${button} is not under the block's bar ${when}`);
    }
  };
  const turnWide = async () => {
    await page.setViewportSize(side);
    await until(async () => (side !== WIDE || (await page.locator('#about-more').count()) === 0) && (await page.locator('#about-block-dock').count()) === 0, 'the wide layout');
    await wait(400);
  };
  const opens = async () => {
    if (typeof press === 'function') await press(page);
    else for (const at of press) await page.locator(at).click();
  };
  await dockThere('before the sheet');
  if (sideways) await turnWide();
  await opens();
  if (sideways) {
    await page.locator(sideways).waitFor();
    await wait(400);
  } else {
    await page.locator(buttons[0]).waitFor();
    await wait(400);
    await pressable('before a turn');
    await turnWide();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#about-more').waitFor();
  await wait(600);
  await pressable('back on the phone');
  same(await page.locator('#about-block-dock:popover-open').count(), 0, 'bars of the block drawn over the sheet back on the phone');
  if (then) {
    await then(page);
    await wait(400);
    await pressable('after the next step', later);
  }
  await leave(page);
  await page.locator(sheet).waitFor({ state: 'detached' });
  await dockThere('after the sheet');
};
const turnedTwice = async ({ open }) => {
  const page = await open();
  await page.locator('#about-block-dock:popover-open').waitFor();
  await cropOpens(page);
  for (const [width, height] of [[780, 360], [390, 844], [780, 360], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await wait(700);
    for (const button of ['#crop-cancel', '#crop-use']) {
      await page.locator(button).scrollIntoViewIfNeeded();
      same(await clearOfBar(page, await page.locator(button).boundingBox()), true, `${button} is not under the block's bar at ${width}`);
    }
  }
  await page.locator('#crop-cancel').click();
  await page.locator('#about-block-dock:popover-open').waitFor();
};
const REFUSALS = {
  'a server error': [500, 'down'],
  'another device': [409, 'the draft changed since'],
  'a page too large': [413, 'too large'],
  'another login': [401, 'not logged in'],
  'too many tries': [429, 'too many'],
  'a server that is down': [503, 'down'],
  'a cut connection': ['cut', '']
};
const told = (page) =>
  page.evaluate(() => {
    const sheet = document.querySelector('#about-status-notice');
    const bar = document.querySelector('#about-draft');
    return { sheet: sheet?.open ? sheet.innerText.replace(/\s+/g, ' ').trim() : '', strip: document.querySelector('#about-not-published')?.textContent ?? '', bar: bar?.textContent ?? '' };
  });
const byKey = async (page) => {
  await page.locator('#about-done').focus();
  await page.keyboard.press('Enter');
};
const pressThen = async ({ api, open }, refusal, press = (page) => page.locator('#about-done').click()) => {
  const page = await open();
  await type(page, ' mine');
  await until(() => api.md === 'start mine', 'the words saved');
  await page.keyboard.press('Escape');
  await page.locator('#about-block-modal').waitFor({ state: 'hidden' });
  await page.waitForFunction(() => !history.state?.mobileSheet);
  let answer;
  api.refusing = new Promise((done) => (answer = done));
  [api.refuses, api.why] = refusal;
  await press(page);
  await until(() => api.published.length === 1, 'the press sent');
  return { page, answer };
};
const okay = async (page) => {
  await page.locator('#about-status-notice button', { hasText: 'ok' }).click();
  await page.locator('#about-status-notice').waitFor({ state: 'detached' });
  await wait(300);
};
const isTold = async (page, phone, when) => {
  await until(async () => (phone ? (await told(page)).sheet.startsWith('not published ') : (await told(page)).bar.startsWith('not published: ')), `the refusal ${when}`);
  await wait(400);
  const { sheet, strip } = await told(page);
  same([sheet.startsWith('not published '), strip], [phone, ''], `the sheet and the strip ${when}`);
};
const waitsForBlock = (refusal, shut) => async (at) => {
  const { api, phone } = at;
  const { page, answer } = await pressThen(at, refusal);
  await type(page, ' ab');
  answer();
  await until(async () => (await told(page)).bar.startsWith('not published: '), 'the refusal');
  await page.keyboard.type(' cd ef', { delay: 30 });
  await page.keyboard.press('Enter');
  await page.keyboard.type('gh', { delay: 30 });
  same([(await seen(page)).text.replace(/\s+/g, ' '), await told(page).then(({ sheet, strip }) => [sheet, strip])], ['start mine ab cd ef gh', ['', phone ? 'not published' : '']], 'the words, the sheet and the strip while typing');
  if (refusal[0] !== 409) await until(() => /gh/.test(api.md), 'the later words saved');
  await wait(300);
  same([(await told(page)).strip, api.published.length], [phone ? 'not published' : '', 1], 'the strip and the publishes after a later save');
  if (shut === 'back' && phone) await page.goBack();
  else if (shut === 'escape') await page.keyboard.press('Escape');
  else await page.locator('#about-modal-close').click();
  await page.locator('#about-block-modal').waitFor({ state: 'detached' });
  await isTold(page, phone, 'after the block');
  if (refusal[1]) same((phone ? (await told(page)).sheet : (await told(page)).bar).includes(refusal[1]), true, 'the reason');
  if (!phone) return;
  await okay(page);
  same(await told(page), { sheet: '', strip: 'not published', bar: 'not published' }, 'after ok');
  same(api.live, 'start', 'public');
};
const waitsWhileTurned = async (at) => {
  const { page, answer } = await pressThen(at, REFUSALS['a server error']);
  await type(page, ' ab');
  answer();
  await until(async () => (await told(page)).strip === 'not published', 'the strip');
  await page.setViewportSize({ width: 844, height: 390 });
  await until(async () => (await told(page)).bar === 'not published: down', 'the bar');
  await wait(400);
  same(await told(page), { sheet: '', strip: '', bar: 'not published: down' }, 'turned');
  await page.setViewportSize({ width: 390, height: 844 });
  await until(async () => (await told(page)).strip === 'not published', 'the strip again');
  await wait(400);
  same((await told(page)).sheet, '', 'the sheet over the open block');
  await page.locator('#about-modal-close').click();
  await isTold(page, true, 'after the block');
};
const landsBehindBlock = async (at) => {
  const { api } = at;
  api.answers = 'late';
  const { page, answer } = await pressThen(at, [false, '']);
  await page.locator('#about-editor [data-block]').first().locator('[role="button"]').first().click();
  await page.locator('#about-block-modal').waitFor();
  answer();
  await until(async () => (await told(page)).strip === 'not published', 'the strip');
  api.late();
  await until(async () => (await told(page)).strip === '', 'the page is public');
  await page.locator('#about-modal-close').click();
  await page.locator('#about-block-modal').waitFor({ state: 'detached' });
  await wait(800);
  same(await told(page), { sheet: '', strip: '', bar: '' }, 'after the block');
};
const refusedOver = (sheet) => async (at) => {
  const { page, answer } = await pressThen(at, REFUSALS['a server error']);
  if (sheet) {
    await page.locator(sheet[0]).click();
    await page.locator(sheet[1]).waitFor();
  }
  answer();
  await isTold(page, true, 'at once');
  await wait(800);
  await isTold(page, true, 'until ok');
  await okay(page);
  same([await told(page), sheet ? await page.locator(sheet[1]).count() : 1], [{ sheet: '', strip: 'not published', bar: 'not published' }, 1], 'after ok');
};
const holdAt = async (page, x, y) => {
  const tell = (type) =>
    page.evaluate(([name, clientX, clientY]) => {
      const el = (window.finger = name === 'pointerdown' ? document.elementFromPoint(clientX, clientY) : window.finger);
      el.dispatchEvent(new PointerEvent(name, { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX, clientY, bubbles: true, cancelable: true }));
    }, [type, x, y]);
  await tell('pointerdown');
  await wait(600);
  await tell('pointerup');
};
const fullPage = failedPress(async ({ api, page, cut }) => {
  await cut(false);
  await until(async () => (await told(page)).strip === 'not published', 'the strip');
  const block = await page.locator('#about-editor [data-block]').first().boundingBox();
  const add = async () => {
    await wait(300);
    await holdAt(page, block.x + 60, block.y + block.height + 60);
    await until(async () => (await told(page)).sheet === '60 blocks at most ok', 'the notice of a full page');
    await wait(700);
  };
  for (const leave of ['ok', 'outside']) {
    await add();
    await LEAVES[leave](page);
    await page.locator('#about-status-notice').waitFor({ state: 'detached' });
    await wait(500);
    same(await told(page), { sheet: '', strip: 'not published', bar: 'not published' }, `after ${leave} on the notice of a full page`);
  }
  same([api.published, api.live], [[], 'start'], 'public');
  await page.locator('#about-done').tap();
  await page.locator('#about-undo').waitFor({ state: 'detached' });
  same(api.live, 'start mine', 'public after the next press');
});
const saysFull = async ({ api, phone }, page, what, tried = 0) => {
  await until(async () => (await told(page)).bar === '60 blocks at most', `the word of a full page after ${what}`);
  await wait(1500);
  const blocks = await page.locator('#about-editor [data-block]').count();
  same([await told(page), blocks, await page.locator('#about-block-modal').count(), api.tried], [{ sheet: phone ? '60 blocks at most ok' : '', strip: '', bar: '60 blocks at most' }, 60, 0, tried], `after ${what}`);
};
const fullCopy = (button) => async (at) => {
  const { api, open, phone } = at;
  api.full = true;
  const page = await open();
  const press = (what) => (phone ? what.tap() : what.click());
  await press(page.locator('#about-editor [data-block]').first().locator('[role="button"]').first());
  await page.locator('#about-block-modal').waitFor();
  await wait(650);
  if (button === '#about-cell-duplicate') {
    await press(page.locator('#about-modal-close'));
    await page.locator('#about-block-modal').waitFor({ state: 'detached' });
    await wait(650);
  }
  await press(page.locator(button));
  await saysFull(at, page, button);
  if (!phone) return;
  await okay(page);
  same((await told(page)).sheet, '', 'after ok');
};
const writeThen = async ({ api, open, phone }, sent) => {
  api.full = true;
  const page = await open();
  const press = (what) => (phone ? what.tap() : what.click());
  const openFirst = async () => {
    await press(page.locator('#about-editor [data-block]').first().locator('[role="button"]').first());
    await page.locator('#about-block-modal').waitFor();
    await wait(650);
  };
  await openFirst();
  await type(page, ' x');
  await sent(page);
  return { page, copy: () => press(page.locator('#about-duplicate')) };
};
const FULL_WORDS = '60 blocks at most';
const barTimes = (page) =>
  page.evaluate(() => {
    const bar = document.querySelector('#about-draft');
    window.barWords = [[bar.textContent, performance.now()]];
    new MutationObserver(() => {
      const now = document.querySelector('#about-draft').textContent;
      if (now !== window.barWords.at(-1)[0]) window.barWords.push([now, performance.now()]);
    }).observe(bar.closest('header') ?? document.body, { subtree: true, childList: true, characterData: true });
  });
const barHeard = async (page) => {
  const heard = await page.evaluate(() => window.barWords);
  return heard.map(([words, from], i) => [words, i + 1 < heard.length ? Math.round(heard[i + 1][1] - from) : null]);
};
const fullUnsaved = async (at) => {
  const { api, phone } = at;
  const { page, copy } = await writeThen(at, async (on) => {
    api.broken = 503;
    await type(on, ' y');
    await until(async () => (await told(on)).bar === 'not saved', 'not saved');
  });
  await barTimes(page);
  await copy();
  if (phone) {
    await until(async () => (await told(page)).sheet === `${FULL_WORDS} ok`, 'the notice of a full page');
    await wait(4000);
    same((await told(page)).sheet, `${FULL_WORDS} ok`, 'the notice until ok');
    await okay(page);
  } else {
    await until(async () => (await barHeard(page)).at(-1)[0] === 'not saved' && (await barHeard(page)).length === 3, 'not saved after the word of a full page');
    const [, [words, ms]] = await barHeard(page);
    same([words, ms > 2500 && ms < 6000], [FULL_WORDS, true], `the word of a full page for ${ms} ms`);
  }
  same([(await told(page)).bar, await page.locator('#about-editor [data-block]').count()], ['not saved', 60], 'after the words');
  api.broken = false;
  await page.locator('#about-retry-save').click();
  await until(async () => (await told(page)).bar === 'draft', 'the save');
  await wait(400);
  same((await told(page)).sheet, '', 'the sheet after the save');
};
const fullWhileSaving = (way) => async (at) => {
  const { api, phone } = at;
  let land;
  const { page, copy } = await writeThen(at, async (on) => {
    await until(() => api.tried === 1, 'the first save');
    api.held = new Promise((done) => (land = done));
    await type(on, ' y');
    await until(() => api.tried === 2, 'the save hangs');
  });
  await copy();
  await until(async () => (await told(page))[phone ? 'sheet' : 'bar'].startsWith(FULL_WORDS), 'the word of a full page');
  if (way !== 'less') land();
  if (way === 'lands') {
    await wait(1200);
    same((await told(page))[phone ? 'sheet' : 'bar'], phone ? `${FULL_WORDS} ok` : FULL_WORDS, 'the word right after the save');
    if (phone) await okay(page);
    await until(async () => (await told(page)).bar === 'draft', 'draft after the word');
    return;
  }
  await page.locator('#about-editor [data-block]').last().locator('[role="button"]').first().focus();
  await page.keyboard.press('Delete');
  await until(async () => (await page.locator('#about-editor [data-block]').count()) === 59, 'one block less');
  await wait(200);
  same((await told(page)).bar === FULL_WORDS, false, 'the word of a full page with 59 blocks');
  land();
};
const fullEnds = async (page, before, after, asked = 1) => {
  await until(async () => (await barHeard(page)).length === 3 && (await told(page)).bar === after, `${after} after the word of a full page`);
  const heard = await barHeard(page);
  same([heard.map(([said]) => said), heard[1][1] > 2500 + (asked - 1) * 1200 && heard[1][1] < 7000], [[before, FULL_WORDS, after], true], `the words of the bar, ${heard[1][1]} ms for a full page`);
};
const barBox = (page) => page.evaluate(() => document.querySelector('#about-draft').getBoundingClientRect().toJSON());
const saysAloud = (page, said) => page.evaluate((words) => [...document.querySelectorAll('[role="status"], [role="alert"], [aria-live]')].filter((el) => el.getAttribute('aria-live') !== 'off' && el.textContent.includes(words)).length, said);
const REFUSED = 'not published: down';
const stripStays = async (page, when) => {
  await wait(700);
  same([await told(page), await saysAloud(page, 'down')], [{ sheet: '', strip: 'not published', bar: 'not published' }, 0], when);
};
const copyInBlock = async (page) => {
  await page.locator('#about-editor [data-block]').first().locator('[role="button"]').first().tap();
  await page.locator('#about-block-modal').waitFor();
  await wait(650);
  await page.locator('#about-duplicate').tap();
  await until(async () => (await told(page)).sheet === `${FULL_WORDS} ok`, 'the notice of a full page');
  await wait(650);
};
const refusedOnPhone = async (at, seen = true) => {
  at.api.full = true;
  const { page, answer } = await pressThen(at, REFUSALS['a server error']);
  if (!seen) return { page, answer };
  answer();
  await isTold(page, true, 'at first');
  await wait(650);
  return { page };
};
const closedStays = (leave) => async (at) => {
  const { api } = at;
  const { page } = await refusedOnPhone(at);
  await LEAVES[leave](page);
  await stripStays(page, `after ${leave} on the reason`);
  await copyInBlock(page);
  if (leave === 'x') await LEAVES.x(page);
  else await tapsAt(page, '#about-status-notice-ok', [150]);
  await stripStays(page, 'after ok on the notice of a full page');
  same([await page.locator('dialog[open]').count(), await page.locator('#about-editor [data-block]').count()], [0, 60], 'what the taps opened, and the blocks');
  await page.locator('#about-not-published').tap();
  await isTold(page, true, 'after a tap on the strip');
  await wait(650);
  await LEAVES[leave](page);
  await stripStays(page, 'after the second look');
  await page.locator('#about-done').tap();
  await isTold(page, true, 'after the next press that is refused');
  await wait(650);
  await LEAVES[leave](page);
  await stripStays(page, 'after the second refusal');
  api.refuses = false;
  await page.locator('#about-done').tap();
  await page.locator('#about-undo').waitFor({ state: 'detached' });
  same([await page.locator('#about-not-published').count(), api.live], [0, 'start mine'], 'the strip and public after a publish that lands');
};
const comesUnderFull = async (at) => {
  const { page, answer } = await refusedOnPhone(at, false);
  await copyInBlock(page);
  same(await page.locator('#about-done').getAttribute('aria-label'), 'publishing…', 'the button under the notice');
  answer();
  await until(async () => (await page.locator('#about-done').getAttribute('aria-label')) !== 'publishing…', 'the refusal');
  await wait(400);
  same((await told(page)).sheet, `${FULL_WORDS} ok`, 'the notice while the refusal comes');
  await LEAVES.ok(page);
  await isTold(page, true, 'after the notice');
  await wait(650);
  await LEAVES.ok(page);
  await stripStays(page, 'after ok on the reason');
};
const fullRefused = (way) => async (at) => {
  const { api, phone } = at;
  api.full = true;
  const { page, answer } = await pressThen(at, REFUSALS['a server error']);
  const openFirst = async () => {
    const first = page.locator('#about-editor [data-block]').first().locator('[role="button"]').first();
    await (phone ? first.tap() : first.click());
    await page.locator('#about-block-modal').waitFor();
    await wait(650);
  };
  if (phone) {
    await openFirst();
    answer();
    await until(async () => (await told(page)).strip === 'not published', 'the strip');
    await page.locator('#about-duplicate').tap();
    await until(async () => (await told(page)).sheet === `${FULL_WORDS} ok`, 'the notice of a full page');
    await wait(3500);
    same((await told(page)).sheet, `${FULL_WORDS} ok`, 'the notice until it is closed');
    if (way === 'taps') await tapsAt(page, '#about-status-notice-ok', [150]);
    else await LEAVES[way === 'cross' ? 'x' : 'ok'](page);
    await isTold(page, true, 'after the notice of a full page');
    same([(await told(page)).sheet, await saysAloud(page, 'down')], ['not published down ok', 0], 'the reason after the notice');
    if (way === 'taps') return;
    await wait(650);
    await LEAVES.ok(page);
    await page.locator('#about-status-notice').waitFor({ state: 'detached' });
    await stripStays(page, 'after ok on the reason');
    return;
  }
  answer();
  await isTold(page, false, 'at first');
  await openFirst();
  await page.locator('#about-modal-close').click();
  await page.locator('#about-block-modal').waitFor({ state: 'detached' });
  await wait(300);
  const box = await barBox(page);
  await barTimes(page);
  const copy = page.locator('#about-cell-duplicate');
  await copy.click();
  await until(async () => (await told(page)).bar === FULL_WORDS, 'the word of a full page');
  if (way === 'less') {
    await page.locator('#about-editor [data-block]').last().locator('[role="button"]').first().focus();
    await page.keyboard.press('Delete');
    await until(async () => (await told(page)).bar === REFUSED, 'the reason with 59 blocks');
    const heard = await barHeard(page);
    same([heard.map(([said]) => said), heard[1][1] < 2500], [[REFUSED, FULL_WORDS, REFUSED], true], 'the words around the delete');
    await wait(3500);
    same([(await told(page)).bar, (await barHeard(page)).length], [REFUSED, 3], 'the reason later');
  } else {
    if (way === 'twice') {
      await wait(1500);
      await copy.click();
    }
    await fullEnds(page, REFUSED, REFUSED, way === 'twice' ? 2 : 1);
  }
  await wait(300);
  same([await barBox(page), await saysAloud(page, REFUSED), await page.locator('#about-editor [data-block]').count()], [box, 1, way === 'less' ? 59 : 60], 'the place of the reason, who says it and the blocks');
};
const fullSaved = (cut, after) => async (at) => {
  at.api.cut = cut;
  const { page, copy } = await writeThen(at, async (on) => {
    await until(async () => at.api.tried === 1 && (await told(on)).bar === after, 'the save');
    await wait(300);
  });
  await barTimes(page);
  await copy();
  await fullEnds(page, after, after);
};
const fullThenFails = (held) => async (at) => {
  const { api } = at;
  let land;
  const { page, copy } = await writeThen(at, async (on) => {
    await until(async () => api.tried === 1 && (await told(on)).bar === 'draft', 'the first save');
    if (!held) return;
    api.held = new Promise((done) => (land = done));
    await type(on, ' y');
    await until(() => api.tried === 2, 'the save hangs');
  });
  const { bar } = await told(page);
  await barTimes(page);
  await copy();
  await until(async () => (await told(page)).bar === FULL_WORDS, 'the word of a full page');
  land?.();
  if (held) await wait(300);
  api.broken = 503;
  await type(page, ' z');
  await fullEnds(page, bar, 'not saved');
};
const fullPick = async (at) => {
  const { api, open } = at;
  api.full = true;
  const page = await open();
  const last = page.locator('#about-editor [data-block]').last();
  await last.scrollIntoViewIfNeeded();
  const { x, y } = await last.boundingBox();
  await last.locator('[role="button"]').first().focus();
  await page.keyboard.press('Delete');
  await until(() => api.tried === 1, 'the delete is saved');
  await page.mouse.click(x + 20, y + 20);
  await page.locator('#about-pick-text').waitFor();
  await page.keyboard.press('ControlOrMeta+z');
  await until(() => api.tried === 2, 'the undo is saved');
  await wait(500);
  await page.locator('#about-pick-text').click();
  await saysFull(at, page, 'a kind picked after an undo', 2);
};
const placeOf = (page, id) =>
  page.evaluate((wanted) => {
    const cell = [...document.querySelectorAll('#about-editor [data-block]')].find((el) => el.dataset.block === wanted);
    const { top, bottom } = cell.getBoundingClientRect();
    const dock = document.querySelector('#about-block-dock');
    const floor = dock?.matches(':popover-open') ? dock.getBoundingClientRect().top : window.innerHeight;
    const strip = document.querySelector('#about-too-long, #about-not-saved')?.parentElement;
    const heads = [...document.querySelectorAll('header')].map((el) => el.getBoundingClientRect()).filter((box) => box.top <= 0 && box.bottom > 0);
    const roof = Math.max(...heads.map((box) => box.bottom), strip?.getBoundingClientRect().bottom ?? 0, 0);
    return { clear: top >= roof && bottom <= floor, scroll: Math.round(window.scrollY) };
  }, id);
const picked = (page) => page.evaluate(() => [...document.querySelectorAll('#about-editor [data-block] > [aria-pressed="true"]')].map((el) => el.parentElement.dataset.block).join());
const pressInPlace = async (page, phone, at) => {
  const box = await page.locator(at).boundingBox();
  const spot = [box.x + box.width / 2, box.y + box.height / 2];
  await (phone ? page.touchscreen.tap(...spot) : page.mouse.click(...spot));
};
const STUCK = 'not saved: refused';
const isStuck = async (page) => (await told(page)).bar === STUCK || (await page.locator('#about-not-saved').count()) === 1;
const heardOut = async (page) => {
  await until(async () => (await told(page)).sheet === 'not saved refused ok', 'the reason of the save');
  await wait(650);
  await page.locator('#about-status-notice-ok').tap();
  await page.locator('#about-status-notice').waitFor({ state: 'detached' });
};
const refusedSave = async ({ api, open, phone }) => {
  api.full = true;
  const page = await open();
  api.broken = 400;
  await type(page, ' x');
  await until(() => isStuck(page), 'not saved');
  await wait(400);
  await (phone ? page.locator('#about-modal-close').tap() : page.locator('#about-modal-close').click());
  await page.locator('#about-block-modal').waitFor({ state: 'detached' });
  if (phone) await heardOut(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await wait(650);
  const broke = [];
  page.on('pageerror', (err) => broke.push(err.message));
  const retry = async (meanwhile, windows = 0) => {
    const { tried } = api;
    const refusal = page.waitForResponse((res) => res.request().method() === 'PUT' && res.status() === 400);
    let answer;
    api.refused = new Promise((done) => (answer = done));
    await pressInPlace(page, phone, '#about-retry-save');
    await until(() => api.tried === tried + 1, 'the retry');
    await meanwhile?.();
    answer();
    await refusal;
    await until(() => isStuck(page), 'not saved again');
    await wait(500);
    if (phone && !meanwhile) await heardOut(page);
    same([await page.locator('#about-block-modal').count(), broke], [windows, []], 'open blocks and errors');
  };
  return { page, retry };
};
const showsBlamed = async (at) => {
  const { api, phone } = at;
  const { page, retry } = await refusedSave(at);
  const first = await picked(page);
  api.blames = { block: LAST };
  await type(page, ' y');
  await page.keyboard.press('Escape');
  await page.locator('#about-block-modal').waitFor({ state: 'detached' });
  await until(() => isStuck(page), 'the save of the page itself');
  await page.evaluate(() => window.scrollTo(0, 0));
  await wait(1200);
  same([await picked(page), (await placeOf(page, LAST)).scroll], [first, 0], 'a save the page sent by itself');
  const before = JSON.stringify(api.asked);
  await retry();
  same([await picked(page), (await placeOf(page, LAST)).clear, await page.evaluate(() => document.activeElement?.closest('input, textarea, [contenteditable]') !== null)], [LAST, true, false], 'the block of the refusal');
  same(JSON.stringify(api.asked), before, 'the page that is sent');
  api.blames = { block: FILL[0].id };
  await retry();
  same([await picked(page), (await placeOf(page, FILL[0].id)).clear], [FILL[0].id, true], 'another block');
  const { scroll } = await placeOf(page, LAST);
  api.broken = false;
  await pressInPlace(page, phone, '#about-retry-save');
  await until(async () => (await told(page)).bar === 'draft', 'the save');
  await wait(400);
  same([await picked(page), (await placeOf(page, LAST)).scroll], [FILL[0].id, scroll], 'after a retry that is taken');
};
const showsBlamedPublish = async (at) => {
  const { api, open, phone } = at;
  Object.assign(api, { full: true, md: 'start more' });
  const page = await open();
  const was = await picked(page);
  Object.assign(api, { broken: 400, blames: { block: LAST } });
  const press = (id) => (phone ? page.locator(id).tap() : page.locator(id).click());
  await press('#about-done');
  await until(() => isStuck(page), 'the publish refused');
  await wait(500);
  if (phone) await heardOut(page);
  same([await picked(page), (await placeOf(page, LAST)).scroll], [was, 0], 'after publish');
  await press('#about-retry-save');
  await until(async () => (await picked(page)) === LAST, 'the block after retry');
  await wait(400);
  if (phone) await heardOut(page);
  same([(await placeOf(page, LAST)).clear, (await told(page)).bar, api.published], [true, phone ? 'not saved' : STUCK, []], 'after retry');
};
const showsUnderStrip = async (at) => {
  at.api.cut = true;
  const { page, retry } = await refusedSave(at);
  at.api.blames = { block: FILL[0].id };
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await wait(300);
  const { clear } = await placeOf(page, FILL[0].id);
  same(clear, false, 'the block in sight before the retry');
  await retry();
  same([await page.locator('#about-not-saved').count(), await picked(page), (await placeOf(page, FILL[0].id)).clear], [1, FILL[0].id, true], 'the block under the strip');
};
const keepsPlace = (blames, meanwhile, windows) => async (at) => {
  const { api } = at;
  const { page, retry } = await refusedSave(at);
  const was = await picked(page);
  api.blames = blames;
  await retry(meanwhile && (() => meanwhile(page)), windows);
  same([await picked(page), (await placeOf(page, LAST)).scroll], [was, 0], 'the pick and the place');
};
const middleOf = async (page, at) => {
  const box = await page.locator(at).boundingBox();
  return [box.x + box.width / 2, box.y + box.height / 2];
};
const SAME_PRESS_MS = 500;
const PRESS_TRIES = 5;
class LatePress extends Error {}
const hearPresses = () => {
  window.heardPresses = [];
  for (const type of ['pointerdown', 'keydown', 'popstate']) window.addEventListener(type, () => window.heardPresses.push({ type, from: performance.now() }), true);
};
const inTime = async (page, type, count, press) => {
  await page.evaluate((heard) => {
    window.heardPresses = [];
    window.addEventListener(heard, () => (window.heardPresses.at(-1).to = performance.now()), true);
  }, type);
  await press();
  let heard;
  await until(async () => {
    heard = await page.evaluate((of) => window.heardPresses.filter((one) => one.type === of && one.to), type);
    return heard.length >= count;
  }, `the page heard ${count} of ${type}`);
  const gap = Math.max(...heard.slice(1).map((one, i) => one.to - heard[i].from));
  if (gap >= SAME_PRESS_MS) throw Object.assign(new LatePress('late'), { gap: Math.round(gap) });
};
const triedAgain = (run) => async (at) => {
  const gaps = [];
  while (gaps.length < PRESS_TRIES) {
    const on = gaps.length ? await browserOf(at.context.browser(), VIEWS.phone) : at;
    try {
      await on.context.addInitScript(hearPresses);
      return await run(on);
    } catch (err) {
      if (!(err instanceof LatePress)) throw err;
      gaps.push(err.gap);
    } finally {
      if (on !== at) await on.context.close();
    }
  }
  throw new Error(`the press was late in all ${PRESS_TRIES} tries, so the sheet was not checked: ${gaps.join(', ')} ms after the one before, not under ${SAME_PRESS_MS}`);
};
const tapsAt = async (page, at, gaps) => {
  const [x, y] = await middleOf(page, at);
  await inTime(page, 'pointerdown', gaps.length + 1, async () => {
    await page.touchscreen.tap(x, y);
    for (const gap of gaps) {
      await wait(gap);
      await page.touchscreen.tap(x, y);
    }
  });
};
const escapeTwice = (page) =>
  inTime(page, 'keydown', 2, async () => {
    await page.keyboard.press('Escape');
    await wait(200);
    await page.keyboard.press('Escape');
  });
const focusAt = (page) => page.evaluate(() => (document.activeElement === document.body ? 'nowhere' : document.activeElement.id));
const SENTENCE = ['a friend ', 'of mine ', 'from school'];
const typesElsewhere = (refusal, stays) => async (at) => {
  const { api, phone } = at;
  const { page, answer } = await pressThen(at, refusal);
  if (phone) await page.setViewportSize(WIDE);
  const search = page.locator('#friends-search');
  await search.click();
  await page.keyboard.type(SENTENCE[0], { delay: 30 });
  answer();
  await page.keyboard.type(SENTENCE[1], { delay: 30 });
  if (stays) await until(async () => (await told(page)).bar.startsWith('not published'), 'the refusal');
  else await closed(page);
  await wait(300);
  await page.keyboard.type(SENTENCE[2], { delay: 30 });
  await wait(500);
  same([await search.inputValue(), await focusAt(page)], [SENTENCE.join(''), 'friends-search'], 'the search and the focus');
  same([await page.locator('#about-editor').count(), api.md, api.published.length], [stays ? 1 : 0, 'start mine', 1], 'the editor, the draft and the publishes');
};
const LINE = ' we go to the sea at ten or so if that is ok';
const keepsFrames = (page) =>
  page.evaluate(() => {
    window.framesSeen = [];
    const look = () => {
      const now = [document.querySelector('#about-editor') ? 'editor' : 'profile', document.querySelector('#about-block-modal') ? 'block' : 'no block', document.activeElement?.isContentEditable ? 'text' : (document.activeElement?.id ?? '')].join(' ');
      if (window.framesSeen.at(-1) !== now) window.framesSeen.push(now);
      window.framing = requestAnimationFrame(look);
    };
    look();
  });
const framesOf = (page) => page.evaluate(() => (cancelAnimationFrame(window.framing), window.framesSeen));
const wordOf = (page) => page.locator('#about-done').evaluate((el) => el.textContent);
const freed = (page) => page.waitForFunction(() => document.querySelector('#about-done')?.disabled === false);
const typesThrough = (at) => pressThen(at, [false, '']).then(async ({ page, answer }) => {
  const { api } = at;
  await type(page, LINE.slice(0, 6));
  await keepsFrames(page);
  await page.keyboard.type(LINE.slice(6, 14), { delay: 40 });
  same(await page.locator('#about-done').isDisabled(), true, 'the publish is still out');
  answer();
  await page.keyboard.type(LINE.slice(14), { delay: 40 });
  await freed(page);
  await until(() => api.md === `start mine${LINE}`, 'every letter saved');
  await wait(1200);
  same(await framesOf(page), ['editor block text'], 'what was on the screen in every frame');
  same([(await seen(page)).text, api.live, api.published, await wordOf(page), await told(page).then(({ sheet, strip }) => [sheet, strip])], [`start mine${LINE}`, 'start mine', ['start mine'], 'publish', ['', '']], 'the block, public, publishes, the button and notices');
  api.refusing = null;
  await page.keyboard.press('Escape');
  await page.locator('#about-block-modal').waitFor({ state: 'hidden' });
  await page.locator('#about-done').click();
  await closed(page);
  same([api.live, api.published], [`start mine${LINE}`, ['start mine', `start mine${LINE}`]], 'public after the next press');
});
const typesThroughDone = (words) => async ({ api, open }) => {
  api.picture = true;
  const page = await open();
  let answer;
  let saved = 0;
  page.on('request', (r) => r.method() === 'PUT' && r.url().endsWith('/about-blocks') && (saved = Math.max(0, ...r.postDataJSON().blocks.map((b) => b.file ?? 0))));
  api.upload = new Promise((done) => (answer = done));
  await dropPicture(page);
  await until(() => api.uploads === 1, 'the upload on its way');
  same(await wordOf(page), 'done', 'the button');
  await page.locator('#about-done').click();
  await type(page, words.slice(0, 6));
  await keepsFrames(page);
  await page.keyboard.type(words.slice(6, 14), { delay: 40 });
  same(await page.locator('#about-done').isDisabled(), true, 'done still waits for the picture');
  answer();
  await page.keyboard.type(words.slice(14), { delay: 40 });
  await freed(page);
  await until(() => api.md === `start${words}` && saved > 0, 'every letter and the picture saved');
  await wait(1200);
  same(await framesOf(page), ['editor block text'], 'what was on the screen in every frame');
  same([(await seen(page)).text, api.live, api.published, await wordOf(page), await told(page).then(({ sheet, strip }) => [sheet, strip])], [`start${words}`, 'start', [], words ? 'publish' : 'done', ['', '']], 'the block, public, publishes, the button and notices');
};
const picksInBlock = async (at) => {
  const { api } = at;
  const { page, answer } = await pressThen(at, [false, '']);
  await type(page, '');
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  const pick = () => page.evaluate(() => [getSelection().toString(), document.activeElement.isContentEditable]);
  const before = await pick();
  answer();
  await freed(page);
  await wait(500);
  same([await pick(), before[0], await wordOf(page), api.live], [before, 'ne', 'done', 'start mine'], 'the pick, its letters, the button and public');
  await page.keyboard.type('nd');
  await until(() => api.md === 'start mind', 'the letters over the pick saved');
  same([api.live, api.published.length], ['start mine', 1], 'public and publishes');
};
const composesThrough = async (at) => {
  const { api } = at;
  const { page, answer } = await pressThen(at, [false, '']);
  await type(page, ' ');
  const keys = await page.context().newCDPSession(page);
  const composes = (text) => keys.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
  await composes('k');
  await composes('か');
  answer();
  await freed(page);
  await wait(400);
  await composes('かい');
  await keys.send('Input.insertText', { text: '海' });
  await until(() => api.md === 'start mine 海', 'the word saved');
  same([(await seen(page)).text, api.live, api.published], ['start mine 海', 'start mine', ['start mine']], 'the block, public and publishes');
};
const shutsBlock = (typed) => async (at) => {
  const { api } = at;
  const { page, answer } = await pressThen(at, [false, '']);
  await type(page, typed);
  await page.keyboard.press('Escape');
  await page.locator('#about-block-modal').waitFor({ state: 'hidden' });
  answer();
  if (!typed) {
    await closed(page);
    return until(async () => (await focusAt(page)) === 'about-edit', 'the focus on edit about');
  }
  await freed(page);
  await until(() => api.md === `start mine${typed}`, 'the later words saved');
  await wait(500);
  same([await page.locator('#about-editor').count(), (await seen(page)).text, await wordOf(page), api.live], [1, `start mine${typed}`, 'publish', 'start mine'], 'the editor, the block, the button and public');
};
const drag = async (page, { x, y, width, height }, by, held = async () => undefined) => {
  const at = [x + width / 2, y + height / 2];
  await page.mouse.move(...at);
  await page.mouse.down();
  await held();
  await page.mouse.move(at[0] + by, at[1] + by, { steps: 8 });
};
const firstBlock = (page) => page.locator('#about-editor [data-block]').first();
const HANDS = {
  'the block picker is open': {
    takes: async (page) => {
      await page.locator('#about-canvas [data-cell]').first().focus();
      await page.keyboard.press('Enter');
      await page.locator('#about-cell-picker').waitFor();
    },
    leaves: async (page) => same(await page.locator('#about-cell-picker').count(), 1, 'the picker')
  },
  'a block is being drawn': {
    takes: async (page) => {
      const r = await firstBlock(page).boundingBox();
      await drag(page, { ...r, y: r.y + r.height, height: 80 }, 100);
      await page.locator('#about-footprint').waitFor();
      same(await page.locator('#about-cell-picker').count(), 0, 'pickers before the drawing ends');
    },
    leaves: (page) => page.locator('#about-cell-picker').waitFor()
  },
  'a block is being moved': {
    takes: async (page) => drag(page, await firstBlock(page).boundingBox(), 160, () => page.locator('#about-lifted').waitFor()),
    leaves: (_, api) => until(() => api.block.row > 1, 'the block saved in its new place')
  },
  'a block is being resized': {
    takes: async (page) => {
      await firstBlock(page).locator('[role="button"]').first().focus();
      await drag(page, await page.locator('#about-resize-h').boundingBox(), 160);
      await page.locator('#about-size-pill').waitFor();
    },
    leaves: (_, api) => until(() => api.block.h > 4, 'the block saved in its new size')
  }
};
const handIn = ({ takes, leaves }) => async (at) => {
  const { api } = at;
  const { page, answer } = await pressThen(at, [false, '']);
  await takes(page);
  answer();
  await freed(page);
  await wait(500);
  same([await page.locator('#about-editor').count(), await wordOf(page), api.live], [1, 'done', 'start mine'], 'the editor, the button and public');
  await page.mouse.up();
  await leaves(page, api);
  same([api.live, api.published], ['start mine', ['start mine']], 'public and publishes');
};
const turnsThrough = async (at) => {
  const { api } = at;
  const { page, answer } = await pressThen(at, [false, '']);
  await type(page, ' one');
  await page.setViewportSize(WIDE);
  await page.keyboard.type(' two', { delay: 30 });
  answer();
  await page.keyboard.type(' three', { delay: 30 });
  await page.setViewportSize(VIEWS.phone);
  await page.keyboard.type(' four', { delay: 30 });
  await until(() => api.md === 'start mine one two three four', 'every letter saved');
  await wait(500);
  same([(await seen(page)).text, (await focusAt(page)) !== 'about-edit', api.live, api.published], ['start mine one two three four', true, 'start mine', ['start mine']], 'the block, the focus, public and publishes');
};
const restsElsewhere = (field) => async (at) => {
  const { page, answer } = await pressThen(at, [false, '']);
  await page.locator(field).focus();
  answer();
  await closed(page);
  await wait(500);
  same(await focusAt(page), field.slice(1), 'the focus');
};
const bellRings = async (at) => {
  const { page, answer } = await pressThen(at, [false, ''], byKey);
  await page.locator('#notifications').focus();
  answer();
  await closed(page);
  await page.keyboard.press('Enter');
  await page.locator('#notifications-panel').waitFor({ timeout: 3000 });
  same(await page.locator('#about-editor').count(), 0, 'the editor');
};
const comesBack = (leave, press) => async (at) => {
  const { page, answer } = await pressThen(at, [false, ''], press);
  await leave(page);
  answer();
  await closed(page);
  await until(async () => (await focusAt(page)) === 'about-edit', 'the focus on edit about');
};
const holds = async (page, key, ms) => {
  await page.keyboard.down(key);
  await wait(300);
  for (const end = Date.now() + ms; Date.now() < end; await wait(40)) await page.keyboard.down(key);
  await page.keyboard.up(key);
};
const LEAVES = {
  ok: (page) => page.locator('#about-status-notice-ok').tap(),
  x: (page) => page.locator('#about-status-notice-close').tap(),
  outside: (page) => page.touchscreen.tap(190, 90),
  escape: (page) => page.keyboard.press('Escape'),
  back: (page) => page.goBack()
};
const staysThenLeaves = async (at, page, leave) => {
  await isTold(page, true, 'after the first press');
  await wait(700);
  await isTold(page, true, 'a second later');
  await LEAVES[leave](page);
  await page.locator('#about-status-notice').waitFor({ state: 'detached', timeout: 3000 });
  await wait(500);
  same([await told(page), await page.locator('#about-editor').count(), at.api.published.length, at.api.live], [{ sheet: '', strip: 'not published', bar: 'not published' }, 1, 1, 'start'], `after ${leave}`);
};
const blockLeftBy = (press, leave) => async (at) => {
  const { page, answer } = await pressThen(at, REFUSALS['a server that is down']);
  await type(page, ' ab');
  answer();
  await until(async () => (await told(page)).strip === 'not published', 'the strip');
  await wait(300);
  await press(page);
  await page.locator('#about-block-modal').waitFor({ state: 'detached' });
  await staysThenLeaves(at, page, leave);
};
const publishPressed = (press, leave, refusal) => async (at) => {
  const { api, open } = at;
  const page = await open();
  await type(page, ' mine');
  await until(() => api.md === 'start mine', 'the words saved');
  await page.keyboard.press('Escape');
  await page.locator('#about-block-modal').waitFor({ state: 'hidden' });
  await page.waitForFunction(() => !history.state?.mobileSheet);
  await wait(300);
  [api.refuses, api.why] = REFUSALS[refusal];
  await press(page);
  await staysThenLeaves(at, page, leave);
};
const quickOk = async (at) => {
  const { page, answer } = await pressThen(at, REFUSALS['a server that is down']);
  await type(page, ' ab');
  answer();
  await until(async () => (await told(page)).strip === 'not published', 'the strip');
  await page.locator('#about-modal-close').tap();
  await page.locator('#about-status-notice-ok').waitFor();
  await page.locator('#about-status-notice-ok').tap();
  await page.locator('#about-status-notice').waitFor({ state: 'detached', timeout: 3000 });
  await wait(300);
  same(await told(page), { sheet: '', strip: 'not published', bar: 'not published' }, 'after ok');
};
const backTwice = (page) =>
  inTime(page, 'popstate', 2, () =>
    page.evaluate(async () => {
      history.back();
      await new Promise((done) => setTimeout(done, 200));
      history.back();
    })
  );
const UNREAD = {
  'two taps on the x of the block, 150 ms apart': blockLeftBy((page) => tapsAt(page, '#about-modal-close', [150]), 'ok'),
  'two taps on the x of the block, 300 ms apart': blockLeftBy((page) => tapsAt(page, '#about-modal-close', [300]), 'outside'),
  'two taps on the x of the block, 420 ms apart': blockLeftBy((page) => tapsAt(page, '#about-modal-close', [420]), 'x'),
  'four taps on the x of the block': blockLeftBy((page) => tapsAt(page, '#about-modal-close', [200, 200, 200]), 'escape'),
  'escape pressed twice': blockLeftBy(escapeTwice, 'escape'),
  'escape held': blockLeftBy((page) => holds(page, 'Escape', 700), 'back'),
  'back pressed twice': blockLeftBy(backTwice, 'back'),
  'enter held on the x of the block': blockLeftBy((page) => page.locator('#about-modal-close').focus().then(() => holds(page, 'Enter', 700)), 'ok'),
  'two taps on publish, 200 ms apart': publishPressed((page) => tapsAt(page, '#about-done', [200]), 'outside', 'a server that is down'),
  'two taps on publish, 320 ms apart': publishPressed((page) => tapsAt(page, '#about-done', [320]), 'ok', 'a cut connection'),
  'enter held on publish': publishPressed((page) => page.locator('#about-done').focus().then(() => holds(page, 'Enter', 900)), 'ok', 'a server that is down')
};
const typingGoesOn = failedPress(async ({ api, page, cut, says, shut }) => {
  await type(page, ' and');
  await cut(false);
  await until(async () => (await says()) === 'not published', 'the words');
  await wait(300);
  await page.keyboard.type(' on');
  same((await seen(page)).text, 'start mine and on', 'typing goes on');
  await noSheet(page);
  await shut();
  await until(() => api.md === 'start mine and on', 'the words saved');
  await wait(300);
  same(await says(), 'not published', 'the words after typing');
  await noSheet(page);
  same(api.published, [], 'published');
});
const plainRetry = failedPress(
  async ({ api, page, retry, says }) => {
    await retry();
    await until(() => api.md === 'start mine', 'the words saved');
    await page.locator('#about-done').waitFor();
    await wait(800);
    same([api.published, await says()], [[], 'draft'], 'published and the words');
  },
  { plain: true }
);
const onlySaves = async ({ api, retry }, on, want = 'start mine') => {
  await on.locator('#about-retry-save').waitFor();
  api.sent.length = 0;
  await retry(on);
  await until(() => api.sent.length > 0, 'the retry saved');
  await on.locator('#about-done').waitFor();
  await wait(800);
  same([api.published, api.live, api.md], [[], 'start', want], 'published, public and draft');
};
const unsaved = async ({ page, shut }) => {
  await type(page, ' edited');
  await shut();
  return 'start mine edited';
};
const DROPS = {
  'a reload': async (at) => {
    const words = await unsaved(at);
    await at.page.reload({ waitUntil: 'domcontentloaded' });
    await at.edit(at.page);
    await onlySaves(at, at.page, words);
  },
  'leaving the editor': async (at) => {
    const { page } = at;
    const words = await unsaved(at);
    await page.evaluate(() => [...document.querySelectorAll('a[href^="/"]')].find((a) => !/profile|about/.test(a.getAttribute('href'))).click());
    await closed(page);
    await page.goBack();
    await at.edit(page);
    await onlySaves(at, page, words);
  },
  'a second tab': async (at) => {
    const words = await unsaved(at);
    await onlySaves(at, await at.open(), words);
  },
  'a discard': async (at) => {
    const { page, phone } = at;
    await page.locator(phone ? '#about-more' : '#about-save-preset').click();
    await page.locator('#about-discard').click();
    await page.locator('#about-discard-confirm-yes').click();
    await until(async () => (await seen(page)).text === 'start', 'the discard on the screen');
    await onlySaves(at, page, 'start');
  },
  'a log out': async ({ api, page, phone, cut, edit }) => {
    await logOut(page, phone);
    await until(() => api.sent.includes('log out'), 'the log out');
    api.who = { id: ID, name: 'ann' };
    await cut(false);
    await page.goto(`${BASE}/profile/ann`, { waitUntil: 'domcontentloaded' });
    await edit(page);
    await wait(1200);
    same([api.published, api.live, await page.locator('#about-retry-save').count()], [[], 'start', 0], 'published, public and retry');
  },
  'another login': async ({ api, page, retry }) => {
    api.who = BOB;
    const other = await page.context().newPage();
    await other.goto(`${BASE}/robots.txt`);
    await other.evaluate(() => {
      const [, out] = (localStorage.getItem('login-mark') ?? '0 0').split(' ');
      localStorage.setItem('login-mark', `${Date.now()}.x ${out}`);
    });
    if (await page.locator('#about-retry-save').isVisible()) await retry().catch(() => undefined);
    await wait(1200);
    api.who = { id: ID, name: 'ann' };
    if (await page.locator('#about-retry-save').isVisible()) await retry().catch(() => undefined);
    await wait(1200);
    same([api.published, api.live], [[], 'start'], 'published and public');
  }
};
const doneRetry = async ({ api, open }) => {
  api.picture = true;
  const page = await open();
  let answer;
  api.upload = new Promise((done) => (answer = done));
  await dropPicture(page);
  await until(() => api.uploads === 1, 'the upload on its way');
  await page.locator('#about-done').click();
  api.up = false;
  answer();
  await page.locator('#about-retry-save').waitFor();
  api.up = true;
  const button = page.locator('#about-retry-save');
  if (await button.isVisible()) await button.click({ timeout: 2000 }).catch(() => undefined);
  await until(() => api.sent.length > 0, 'the picture saved');
  await wait(800);
  same([api.published, api.live], [[], 'start'], 'published and public');
};

const SHARP = 4;
const endDots = async (page) => {
  const box = await page.locator('#about-draft').boundingBox();
  const shot = await page.screenshot({ clip: { x: box.x - 1, y: box.y, width: box.width + 3, height: box.height } });
  return page.evaluate(
    async ([data, scale]) => {
      const picture = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))]));
      const canvas = document.createElement('canvas');
      canvas.width = picture.width;
      canvas.height = picture.height;
      const pen = canvas.getContext('2d');
      pen.drawImage(picture, 0, 0);
      const { data: px } = pen.getImageData(0, 0, canvas.width, canvas.height);
      const marks = [];
      let mark = null;
      for (let x = 0; x < canvas.width; x += 1) {
        const inked = [];
        for (let y = 0; y < canvas.height; y += 1) {
          const at = (y * canvas.width + x) * 4;
          if ([0, 1, 2].reduce((sum, i) => sum + Math.abs(px[at + i] - px[i]), 0) > 90) inked.push(y);
        }
        if (!inked.length) mark = null;
        else if (mark) Object.assign(mark, { to: x, top: Math.min(mark.top, inked[0]), low: Math.max(mark.low, inked.at(-1)) });
        else marks.push((mark = { from: x, to: x, top: inked[0], low: inked.at(-1) }));
      }
      const other = marks.findLastIndex((m) => m.to - m.from >= 2.6 * scale || m.low - m.top >= 2.6 * scale);
      return marks.slice(other + 1).map((m) => m.to - m.from + 1);
    },
    [shot.toString('base64'), SHARP]
  );
};

const lastDots = async (page) => (await endDots(page)).length;

const NARROWEST = ENGINE === 'webkit' && process.platform === 'linux' ? 774 : 768;
const longReason = async ({ api, open }) => {
  const page = await open();
  await type(page, ' mine');
  await until(() => api.md === 'start mine', 'the words saved');
  await page.keyboard.press('Escape');
  await page.locator('#about-block-modal').waitFor({ state: 'hidden' });
  api.refuses = true;
  const long = 'the page could not be put up right now, '.repeat(8).slice(0, 300);
  for (const why of ['down', 'too many requests. try again in 60s', long]) {
    api.why = why;
    const all = `not published: ${why}`;
    await page.locator('#about-done').click();
    await until(async () => (await page.locator('#about-draft').textContent()) === all, 'the failure is said');
    for (const width of [NARROWEST, 1280]) {
      const what = `${why.length} letters at ${width}`;
      await page.setViewportSize({ width, height: 800 });
      await page.mouse.move(width / 2, 780);
      await wait(200);
      same(await page.locator('#about-more').count(), 0, `phone bars, ${what}`);
      same(await lastDots(page), width === 1280 && why === 'down' ? 0 : 3, `dots at the end, ${what}`);
      await page.locator('#about-draft').hover();
      const tip = page.locator('[role="tooltip"]');
      await tip.waitFor();
      const seen = await tip.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const inside = r.left >= 0 && r.top >= 0 && r.right <= document.documentElement.clientWidth && r.bottom <= document.documentElement.clientHeight;
        return [el.textContent, inside && el.scrollWidth <= el.clientWidth];
      });
      same(seen, [all, true], `the tooltip and if it is in the window, ${what}`);
      await page.mouse.move(width / 2, 780);
      await tip.waitFor({ state: 'detached' });
    }
  }
};

const dotsAtEveryWidth = async ({ api, open }) => {
  const page = await open();
  await type(page, ' mine');
  await until(() => api.md === 'start mine', 'the words saved');
  await page.keyboard.press('Escape');
  await page.locator('#about-block-modal').waitFor({ state: 'hidden' });
  const other = await page.context().newPage();
  await other.goto(`${BASE}/robots.txt`);
  api.refuses = true;
  const wrong = [];
  let alone = 0;
  for (const why of ['down', 'too many requests. try again in 60s']) {
    api.why = why;
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.locator('#about-done').click();
    await until(async () => (await page.locator('#about-draft').textContent()) === `not published: ${why}`, 'the failure is said');
    for (const shape of ['block', 'bubble']) {
      await other.evaluate((round) => {
        localStorage.setItem('settings.shape', JSON.stringify(round));
        localStorage.setItem('settings.textSize', '125');
      }, shape);
      await until(() => page.evaluate(() => Math.round(parseFloat(getComputedStyle(document.documentElement).fontSize)) === 20), 'text at 125');
      for (let width = 990; width >= 955; width -= 1) {
        await page.setViewportSize({ width, height: 800 });
        await page.mouse.move(width / 2, 780);
        await wait(60);
        const cut = await page.locator('#about-draft').evaluate((el) => {
          const [words, reason] = [...el.children].map((part) => part.getBoundingClientRect());
          if (reason.top >= el.getBoundingClientRect().bottom - 1) return words.right <= el.getBoundingClientRect().right ? 'alone' : 'words cut';
          return el.scrollWidth > el.clientWidth || el.lastElementChild.scrollWidth > el.lastElementChild.clientWidth;
        });
        const dots = await endDots(page);
        if (cut === 'alone') alone += 1;
        const right = cut === true ? dots.length === 3 && dots[2] >= dots[0] - 1 : cut !== 'words cut' && dots.length === 0;
        if (!right) wrong.push([why.length, shape, width, cut, dots].join(' '));
      }
    }
  }
  same(wrong, [], 'widths where the dots are not whole');
  same(alone > 0, true, 'widths with no room for a reason were seen');
  await other.close();
};

const failsInPreview = async ({ api, open, phone }) => {
  const page = await open();
  await type(page, ' mine');
  await until(() => api.md === 'start mine', 'the words saved');
  await page.keyboard.press('Escape');
  await page.locator('#about-block-modal').waitFor({ state: 'hidden' });
  await page.waitForFunction(() => !history.state?.mobileSheet);
  if (phone) await page.locator('#about-more').click();
  await page.locator('#about-preview').click();
  const publish = page.locator('#about-preview-publish');
  await publish.waitFor();
  const footer = () =>
    page.evaluate(() =>
      ['footer', 'link', 'discard', 'publish', 'save-preset'].map((part) => {
        const r = document.querySelector(`#about-preview-${part}`).getBoundingClientRect();
        return [part, r.x, r.y, r.width, r.height].join(' ');
      })
    );
  const reads = () =>
    page.evaluate(() => {
      const el = document.querySelector('#about-preview-note');
      const r = el?.getBoundingClientRect();
      return r?.width && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) ? el.textContent : '';
    });
  const before = await footer();
  same(await reads(), '', 'words before a press');
  api.refuses = true;
  await publish.click();
  if (phone) {
    await page.locator('#about-status-notice', { hasText: /not published\W*down/ }).waitFor();
    await page.locator('#about-status-notice button', { hasText: 'ok' }).click();
    await page.locator('#about-status-notice').waitFor({ state: 'detached' });
  } else await until(async () => (await reads()) === 'not published: down', 'the reason in the preview');
  same([await publish.innerText(), await footer()], ['publish', before], 'the button and the footer after a refused publish');
  api.refuses = false;
  api.broken = true;
  await publish.click();
  if (phone) await heardOut(page);
  await until(async () => (await reads()) === (phone ? 'not saved' : STUCK), 'not saved in the preview');
  same([await publish.innerText(), await footer()], ['retry', before], 'the button and the footer after a failed save');
  api.published.length = 0;
  api.broken = false;
  await publish.click();
  await page.locator('#about-undo').waitFor({ state: 'detached' });
  same([api.published, api.live], [['start mine'], 'start mine'], 'published and public after retry');
};

const asleep = (theirs) => async ({ api, context, open }) => {
  await context.addInitScript(() => {
    const day = Date.now.bind(Date);
    Date.now = () => day() + Number(localStorage.getItem('test-slept') ?? 0);
    const send = window.fetch;
    window.saves = { whileHidden: 0, open: 0 };
    window.fetch = (...asked) => {
      if (asked[1]?.method !== 'PUT') return send(...asked);
      window.saves.open += 1;
      if (document.visibilityState === 'hidden') window.saves.whileHidden += 1;
      return send(...asked).finally(() => (window.saves.open -= 1));
    };
  });
  const first = await open();
  await first.evaluate(() => localStorage.setItem('test-slept', '600000'));
  api.shift = 600_000;
  api.up = false;
  await type(first, ' one');
  await first.locator('#about-retry-save').waitFor();
  await first.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await until(() => first.evaluate(() => window.saves.whileHidden > 0 && window.saves.open === 0), 'the save tried once more when the tab was hidden');
  api.up = true;
  const second = await open();
  await until(() => api.md === 'start one', 'the second tab saved the words of the first');
  await type(second, ' two');
  await until(() => api.md === 'start one two', 'the newest text saved');
  await wait(300);
  await second.close();
  await first.goto(`${BASE}/robots.txt`);
  await first.close();
  const want = theirs ? { text: 'start one', retry: true } : { text: 'start one two', retry: false };
  if (theirs) api.save('theirs', 'theirs001');
  api.sent.length = 0;
  for (let visit = 0; visit < 2; visit += 1) {
    const page = await open();
    await wait(300);
    same(await seen(page), want, 'the next visit shows');
    await page.close();
  }
  same(api.sent, [], 'sent by opening');
  const page = await open();
  if (theirs) await page.locator('#about-retry-save').click();
  else await type(page, ' more');
  await until(() => api.md === (theirs ? 'start one' : 'start one two more'), 'typing goes on from the newest text');
};

const CASES = {
  'a press on done never publishes a preset loaded while a picture uploads': doneThenPreset,
  'a press on publish with a picture uploading and a save stuck never hangs the page': stuckThenPublish,
  'a failed publish stays readable while later words are saved': failedPublishStays,
  'a retry after a failed press on publish publishes the page of the retry': retryPublishes,
  'two fast presses on retry after a failed press on publish publish once': retryTwice,
  'a retry that saves and cannot publish says why': retryFails,
  'a save that lands by itself after a failed press on publish publishes nothing and says only not published': landsAlone,
  'a failed press on publish whose save lands while words are typed opens no sheet': typingGoesOn,
  'a failed press in the preview whose save lands by itself says not published there': landsInPreview,
  'the reason of a refused publish stays when the screen is turned, and ok closes only its sheet': turnedAfterRefusal,
  ...Object.fromEntries(Object.entries(REFUSALS).map(([what, refusal], i) => [`a publish refused while a block is typed in is told after the block, ${what}`, waitsForBlock(refusal, ['x', 'escape', 'back'][i % 3])])),
  'a refusal that waits for the open block stands in the bar while the screen is turned': Object.assign(waitsWhileTurned, { views: ['phone'] }),
  'a refusal that waits for the open block is dropped when the page turns out to be public': Object.assign(landsBehindBlock, { views: ['phone'] }),
  ...Object.fromEntries(Object.entries(UNREAD).map(([what, run]) => [`the reason sheet stands after ${what}`, Object.assign(triedAgain(run), { views: ['phone'] })])),
  'the notice of a full page leaves not published in the strip': Object.assign((at) => fullPage(Object.assign(at, { api: Object.assign(at.api, { full: true }) })), { views: ['phone'] }),
  'a press on duplicate in the window on a full page says 60 blocks at most': fullCopy('#about-duplicate'),
  'a press on duplicate on the picked block on a full page says 60 blocks at most': fullCopy('#about-cell-duplicate'),
  'a kind picked after an undo filled the page again says 60 blocks at most': Object.assign(fullPick, { views: ['computer'] }),
  'a press on duplicate on a full page that is not saved says 60 blocks at most, then not saved': fullUnsaved,
  'a press on duplicate on a full page says 60 blocks at most when a save lands right after': fullWhileSaving('lands'),
  'the reason of a refused publish is back after 60 blocks at most': fullRefused('ok'),
  'the reason of a refused publish is back after the cross on 60 blocks at most': Object.assign(fullRefused('cross'), { views: ['phone'] }),
  'the reason of a refused publish stays after two quick taps on ok of 60 blocks at most': Object.assign(triedAgain(fullRefused('taps')), { views: ['phone'] }),
  'a reason closed by ok stays closed after 60 blocks at most, and a tap on the strip opens it': Object.assign(triedAgain(closedStays('ok')), { views: ['phone'] }),
  'a reason closed by the cross stays closed after 60 blocks at most, and a tap on the strip opens it': Object.assign(closedStays('x'), { views: ['phone'] }),
  'a refusal that comes under 60 blocks at most opens after ok': Object.assign(comesUnderFull, { views: ['phone'] }),
  'the reason of a refused publish is back after two presses on duplicate on a full page': Object.assign(fullRefused('twice'), { views: ['computer'] }),
  'the reason of a refused publish is back at once with a deleted block': Object.assign(fullRefused('less'), { views: ['computer'] }),
  'draft is back after 60 blocks at most on a full page that is saved': Object.assign(fullSaved(false, 'draft'), { views: ['computer'] }),
  'the line of a page that is too long is back after 60 blocks at most': Object.assign(fullSaved(true, 'too long'), { views: ['computer'] }),
  'a save that fails right after a press on duplicate on a full page is told after the words': Object.assign(fullThenFails(false), { views: ['computer'] }),
  'a change that fails after a save landed under the words of a full page is told after them': Object.assign(fullThenFails(true), { views: ['computer'] }),
  'the word of a full page goes with a deleted block, also while a save hangs': Object.assign(fullWhileSaving('less'), { views: ['computer'] }),
  'a retry refused for one block picks it and shows it': showsBlamed,
  'a retry of a publish refused for one block picks it and shows it': showsBlamedPublish,
  ...Object.fromEntries(Object.entries({ 'no block': {}, 'an unknown block': { block: 'fern-9' }, 'a block of odd signs': { block: '"] , * <b>' }, 'a block that is no word': { block: { id: 1 } } }).map(([what, blames]) => [`a retry refused with ${what} moves nothing`, keepsPlace(blames)])),
  'a retry refused for one block moves nothing while the cursor is in a field': Object.assign(keepsPlace({ block: LAST }, (page) => page.locator('#friends-search').click()), { views: ['computer'] }),
  'a retry refused for one block moves nothing over an open question': keepsPlace({ block: LAST }, (page) => page.locator('#about-remove-all').click()),
  'a retry refused for one block moves nothing over an open menu': Object.assign(keepsPlace({ block: LAST }, (page) => page.locator('#about-more').click()), { views: ['phone'] }),
  'a retry refused for one block moves nothing over an open block': keepsPlace({ block: LAST }, (page) => page.locator('#about-editor [data-block]').first().locator('[role="button"]').first().click(), 1),
  'a retry refused for one block shows it below the strip of a page that is too long': Object.assign(showsUnderStrip, { views: ['phone'] }),
  'an ok right after the block is closed closes the reason sheet': Object.assign(quickOk, { views: ['phone'] }),
  'a publish refused with a picked block opens its sheet at once': Object.assign(refusedOver(null), { views: ['phone'] }),
  'a publish refused over the size sheet opens its sheet at once': Object.assign(refusedOver(['#about-settings', '#about-settings-dialog']), { views: ['phone'] }),
  'a publish refused over the remove all sheet opens its sheet at once': Object.assign(refusedOver(['#about-remove-all', '#about-remove-all-confirm']), { views: ['phone'] }),
  'the discard sheet is over the bar of the block after a turn': Object.assign(turnedUnderSheet({ press: ['#about-more', '#about-discard'], sheet: '#about-discard-confirm', buttons: ['#about-discard-confirm-no', '#about-discard-confirm-yes'] }), { views: ['phone'] }),
  'the remove all sheet is over the bar of the block after a turn': Object.assign(turnedUnderSheet({ press: ['#about-remove-all'], sheet: '#about-remove-all-confirm', buttons: ['#about-remove-all-confirm-no', '#about-remove-all-confirm-yes'] }), { views: ['phone'] }),
  'the notice of a preset that is not saved is over the bar of the block after a turn': Object.assign(turnedUnderSheet({ press: ['#about-save-preset', '#about-save-preset-2'], sheet: '#about-preset-error', buttons: ['#about-preset-error-ok'] }), { views: ['phone'] }),
  'the crop window is over the bar of the block after a turn': Object.assign(turnedUnderSheet({ press: cropOpens, sheet: '#crop', buttons: ['#crop-cancel', '#crop-use'] }), { views: ['phone'] }),
  'the crop window with another picture is over the bar of the block after a turn': Object.assign(turnedUnderSheet({ press: cropOpens, sheet: '#crop', buttons: ['#crop-cancel', '#crop-use'], then: cropSwapped, leave: (page) => page.locator('#crop-use').click() }), { views: ['phone'] }),
  'the crop window is over the bar of the block after a turn of a small phone': Object.assign(turnedUnderSheet({ press: cropOpens, sheet: '#crop', buttons: ['#crop-cancel', '#crop-use'], side: { width: 667, height: 375 } }), { views: ['phone'] }),
  'the crop window is over the bar of the block on a phone that keeps the bar sideways': Object.assign(turnedTwice, { views: ['phone'] }),
  'the picture window opened sideways is over the bar of the block after a turn': Object.assign(turnedUnderSheet({ press: ['#profile-picture', '#profile-picture-menu [role=menuitem] >> nth=0'], sheet: '#avatar-dialog', buttons: ['#avatar-dialog'], sideways: '#avatar-dialog', leave: (page) => page.keyboard.press('Escape') }), { views: ['phone'] }),
  'the notifications opened sideways are over the bar of the block after a turn': Object.assign(turnedUnderSheet({ press: ['#notifications'], sheet: '#notifications-panel', buttons: ['#notifications-panel'], sideways: '#notifications-panel', leave: (page) => page.locator('#notifications-panel button[aria-label=close]').click() }), { views: ['phone'] }),
  'the account drawer opened sideways is over the bar of the block after a turn': Object.assign(turnedUnderSheet({ press: (page) => page.locator('#user-panel').hover(), sheet: '#user-drawer[data-drawer-open]', buttons: ['#settings', '#logout'], sideways: '#user-panel[data-open=true]', leave: (page) => page.keyboard.press('Escape') }), { views: ['phone'] }),
  'the settings opened from the notifications after a turn are over the bar of the block': Object.assign(turnedUnderSheet({ press: ['#notifications'], sheet: '#user-modal', buttons: ['#notifications-panel'], sideways: '#notifications-panel', then: settingsOver, later: ['#user-modal'], leave: (page) => page.keyboard.press('Escape') }), { views: ['phone'] }),
  'the friends window opened sideways is over the bar of the block after a turn': Object.assign(turnedUnderSheet({ press: ['#friends-manage'], sheet: '#friend-chat', buttons: ['#friend-chat'], sideways: '#friend-manager', leave: (page) => page.keyboard.press('Escape') }), { views: ['phone'] }),
  'a tap as soon as publish is back after a failed press publishes': Object.assign(nextTap(1), { views: ['phone'] }),
  'a tap on retry right after a failed press publishes': Object.assign(nextTap(1, { onRetry: true }), { views: ['phone'] }),
  'two fast taps on retry right after a failed press publish once': Object.assign(nextTap(2, { onRetry: true }), { views: ['phone'] }),
  'two fast taps as soon as publish is back publish once': Object.assign(nextTap(2), { views: ['phone'] }),
  'a tap in the preview as soon as publish is back publishes': Object.assign(nextTap(1, { inPreview: true }), { views: ['phone'] }),
  'a retry after a publish refused for another device shows its draft, and undo has the page to publish': refusedRetry,
  'a publish refused for another device a second time says why, and retry gives way again': refusedTwice,
  'a reload drops the wish of a refused publish': refusedReload,
  'a publish whose answer is lost and that is public closes the editor': lostAnswer,
  'a publish that lands after not published takes the words away': landsLate,
  'words typed after a publish that landed late are a draft and not published goes': Object.assign(landsLateThenWords, { views: ['computer'] }),
  'not published stays while the page is really not public': neverLands,
  'a publish that never answers says no answer': Object.assign(noAnswer, { views: ['computer'] }),
  'a sentence typed in the friends search while a publish lands is whole': typesElsewhere([false, '']),
  'a sentence typed in the friends search while a publish is refused is whole': typesElsewhere([503, 'down'], true),
  'a sentence typed in the friends search while a publish is cut is whole': typesElsewhere(['cut', ''], true),
  'a sentence typed in an open block while a publish lands is whole, and the editor stays': typesThrough,
  'a sentence typed in an open block while done waits for a picture is whole, and the editor stays': typesThroughDone(LINE),
  'a block opened while done waits for a picture stays open': typesThroughDone(''),
  'letters picked in an open block stay picked while a publish lands': picksInBlock,
  ...(ENGINE === 'chromium' ? { 'a word being composed while a publish lands is whole': composesThrough } : {}),
  'a block changed and closed before a publish lands keeps the editor': shutsBlock(' later'),
  'a block opened and closed unchanged before a publish lands closes the editor': shutsBlock(''),
  ...Object.fromEntries(Object.entries(HANDS).map(([name, hand]) => [`${name} when a publish lands: the editor stays`, Object.assign(handIn(hand), { views: ['computer'] })])),
  'a sentence typed on a phone turned while a publish lands is whole': Object.assign(turnsThrough, { views: ['phone'] }),
  'a publish that lands leaves the focus on the link back': Object.assign(restsElsewhere('#phone-back'), { views: ['phone'] }),
  'a publish that lands leaves the focus on the bell': Object.assign(restsElsewhere('#notifications'), { views: ['computer'] }),
  'enter on the bell right after a publish lands opens it': Object.assign(bellRings, { views: ['computer'] }),
  'a publish pressed by key brings the focus to edit about': comesBack(() => undefined, byKey),
  'a publish that lands with the focus on a block brings it to edit about': comesBack((page) => page.locator('#about-editor [data-block] [role="button"]').first().focus()),
  'a publish that lands with the focus nowhere brings it to edit about': comesBack((page) => page.evaluate(() => document.activeElement.blur())),
  'a retry after a plain failed save does not publish': plainRetry,
  'a retry after a failed press on done does not publish': doneRetry,
  ...Object.fromEntries(Object.entries(DROPS).map(([name, run]) => [`${name} drops the wish of a failed press on publish`, failedPress(run)])),
  'a reason ends in whole dots or stays away at every width near 960': Object.assign(dotsAtEveryWidth, { scale: SHARP, views: ['computer'] }),
  'a long reason ends in whole dots and its tooltip stays in the window': Object.assign(longReason, { scale: SHARP, views: ['computer'] }),
  'a publish pressed in the preview that fails says so there, and retry publishes': failsInPreview,
  'after a sleep the words saved last in another tab stay': asleep(false),
  'after a sleep a text another device saved past waits for a press': asleep(true),
  'the last words are saved before a log out': leaves(false),
  'the last words are saved by a log out after an outage': leaves(true),
  'words typed after a refused save while an api without stamps is replaced are kept': rollout,
  'words typed after a press on publish stay a draft': typedAfterPublish,
  'a publish pressed during a save is sent': publishAfter(null),
  'a publish pressed during a save is not sent after another login': publishAfter(BOB, 'in'),
  'a publish pressed during a save is not sent when nothing tells of the other login': publishAfter(BOB),
  'a publish pressed after another login elsewhere says so when the editor closes': publishAfterSaved(BOB, 'not logged in'),
  'a publish pressed after a new name elsewhere says so when the editor closes': publishAfterSaved({ id: ID, name: 'ann2' }, 'that is not your name'),
  'a publish pressed during a save is not sent for another account with the name': publishAfter({ ...BOB, name: 'ann' }),
  'a publish pressed during a save is not sent after a log out': publishAfter({ id: null, name: null }, 'out'),
  ...Object.fromEntries(Object.entries({ ...OLDER, ...SHARED }).map(([name, at]) => [`an older text never covers a newer one saved here, ${name}`, older(at)])),
  ...Object.fromEntries(Object.entries(OLDER).map(([name, at]) => [`a text typed last in an older page is offered, ${name}`, last(at)])),
  ...Object.fromEntries(Object.entries({ ...OLDER, ...SHARED }).map(([name, at]) => [`an older text that was not saved past is offered, ${name}`, alone(at)])),
  'sixty letters typed in one go keep the texts of two older pages known': manyLetters,
  'a text found undecidable stays on retry once the server clock is put right': undecided,
  'a press on retry without network gives way to a draft never shown here, after a reload': pressed('reload'),
  'a press on retry without network gives way to a draft never shown here, after a close': pressed('close'),
  'a press on retry without network over a draft undo could show holds after a reload': pressedOverShown,
  'what another device saves after the press stays, undo has the pressed text': pressed('close', true)
};

(async () => {
  const browser = await playwright[ENGINE].launch();
  let failed = 0;
  const jobs = Object.keys(VIEWS).flatMap((view) => Object.keys(CASES).filter((name) => CASES[name].views?.includes(view) ?? true).map((name) => [`${view}: ${name}`, view, CASES[name]])).filter(([name]) => ONLY.test(name));
  const count = jobs.length;
  const next = async () => {
    while (jobs.length) {
      const [name, view, run] = jobs.shift();
      const at = await browserOf(browser, VIEWS[view], run.scale);
      try {
        await run(at);
        console.log(`ok   ${name}`);
      } catch (err) {
        failed += 1;
        console.log(`FAIL ${name}: ${err.message.split('\n')[0]}`);
      } finally {
        await at.context.close();
      }
    }
  };
  await Promise.all(Array.from({ length: LANES }, next));
  await browser.close();
  console.log(failed ? `${failed} of ${count} failed` : `all ${count} passed`);
  process.exit(failed ? 1 : 0);
})();
