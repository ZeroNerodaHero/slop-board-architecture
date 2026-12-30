const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const UID = '00000000-0000-0000-0000-000000000001';
const SAVE_MS = 300;
const CLEAR_MS = 1000;
const SWAP_MS = 700;
const PUBLISHED = 'save,publish';
const LANES = Number(process.env.LANES || 6);
const ENGINE = process.env.ENGINE || 'chromium';
const ONLY = new RegExp(process.env.ONLY || '');
const block = (id, col) => ({
  id, kind: 'text', col, row: 1, w: 5, h: 4, phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '',
  font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', md: 'words', file: 0, bg: 0
});
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};

async function sentBy(api) {
  for (let i = 0; i < 100 && !api.sent.includes('publish'); i += 1) await wait(50);
  await wait(300);
  return api.sent.join() || 'nothing';
}

async function open(browser, { shape, width, touch, phone, bare }) {
  const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 800 }, hasTouch: touch || phone, isMobile: phone, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript((s) => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    localStorage.setItem('settings.shape', JSON.stringify(s));
  }, shape);
  if (bare) {
    await context.addInitScript(() => {
      const own = Object.getOwnPropertyDescriptor(PointerEvent.prototype, 'pointerType');
      Object.defineProperty(PointerEvent.prototype, 'pointerType', { ...own, get() { return this.type === 'click' ? undefined : own.get.call(this); } });
    });
  }
  const host = new URL(BASE).host;
  await context.routeWebSocket(/.*/, () => {});
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const api = { fail: false, again: false, publishFails: false, saveMs: 0, held: null, publishMs: 0, sent: [] };
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    const page = { blocks: [block('tttttttttt1', 1), block('tttttttttt2', 6), block('tttttttttt3', 11)], cols: 16, pcols: 3, followers: 3, joined: null, avatar: null, socials: { layout: 'row', size: 'medium', links: [] } };
    if (p === '/api/me') return json({ id: UID, name: 'billy', renamed_at: null, has_password: true, held: [], oauth_verified: true });
    if (p === '/api/users/billy') return json({ name: 'billy', bio: 'words', verified: true, avatar: null, presence: 'online', followers: 3 });
    if (p === '/api/users/billy/about-blocks' && req.method() === 'PUT') {
      api.sent.push('save');
      const failing = api.fail;
      await (api.held ?? wait(api.saveMs));
      return failing ? json(api.again ? { error: 'refused' } : {}, api.again ? 500 : 400) : json({ ...page, ...req.postDataJSON(), changed: true });
    }
    if (p === '/api/users/billy/about-blocks/publish') {
      api.sent.push('publish');
      await wait(api.publishMs);
      return api.publishFails ? json({ error: 'down' }, 500) : json(page);
    }
    if (p === '/api/users/billy/about-blocks/draft') return json({ ...page, changed: true });
    if (p === '/api/users/billy/about-blocks/presets') return json([null, null, null]);
    if (p === '/api/users/billy/about-blocks') return json(page);
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (['/api/following', '/api/groups', '/api/dms'].includes(p)) return json([]);
    return json(null, req.method() === 'GET' ? 404 : 403);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(`${BASE}/profile/billy`, { waitUntil: 'domcontentloaded' });
  await page.locator('#about-edit').click();
  await page.locator('#about-undo').waitFor();
  await wait(SWAP_MS);
  return { context, page, api };
}

const boxes = (page) =>
  page.evaluate(() =>
    ['#home', '#phone-back', '#profile-picture', '#profile-title', '#notifications', '#about-settings', '#about-remove-all', '#about-undo', '#about-redo', '#about-preview', '#about-done, #about-retry-save', '#about-save-preset']
      .map((s) => {
        const r = document.querySelector(s)?.getBoundingClientRect();
        return r ? [s, r.x, r.y, r.width, r.height].join(' ') : `${s} none`;
      })
      .join('\n')
  );

async function breakSave({ page, api }) {
  api.fail = true;
  await page.locator('#about-canvas [data-block]').first().focus();
  await page.keyboard.press('Delete');
  await page.locator('#about-retry-save').waitFor();
  await page.waitForFunction(() => document.querySelector('#about-draft')?.textContent === 'not saved');
}

async function twice(browser, view, by, gap) {
  const allowed = gap > SAVE_MS + CLEAR_MS;
  const at = await open(browser, { ...view, touch: view.touch || by === 'touch' });
  const { context, page, api } = at;
  try {
    const before = await boxes(page);
    await breakSave(at);
    expect((await boxes(page)) === before, 'the row moved when the save failed');
    api.fail = false;
    api.saveMs = SAVE_MS;
    api.sent.length = 0;
    const r = await page.locator('#about-retry-save').boundingBox();
    const x = r.x + r.width / 2;
    const y = r.y + r.height / 2;
    const click = () => page.evaluate(() => document.querySelector('#about-done, #about-retry-save').dispatchEvent(new PointerEvent('click', { bubbles: true, cancelable: true, detail: 1, pointerType: 'mouse' })));
    const press = by === 'touch' ? () => page.touchscreen.tap(x, y) : by === 'mouse' ? () => page.mouse.click(x, y) : by === 'assistive click' ? click : () => page.keyboard.press('Enter');
    if (by === 'enter' || by === 'hold') await page.locator('#about-retry-save').focus();
    if (by === 'hold') {
      for (let i = 0; i < 40; i += 1) {
        await page.keyboard.down('Enter');
        await wait(50);
      }
      expect(!api.sent.includes('publish'), 'a held key published');
      await page.keyboard.up('Enter');
      await wait(300);
    } else {
      const t0 = Date.now();
      await press();
      await wait(Math.max(0, gap - (Date.now() - t0)));
      const forgot = await page.evaluate(() => document.querySelector('#about-retry-save') && document.querySelector('#about-draft').textContent !== 'not saved');
      expect(!forgot, 'the status forgot not saved');
      await press();
      if (allowed) await sentBy(api);
      else await wait(500);
    }
    const published = api.sent.includes('publish');
    expect(api.sent[0] === 'save', `retry sent ${api.sent}`);
    expect(allowed || !published, `sent ${api.sent}`);
    if (!published) {
      expect(await page.locator('#about-undo').count(), 'the editor closed');
      expect((await boxes(page)) === before, 'the row moved');
      await wait(CLEAR_MS + 200);
      expect((await page.locator('#about-done').getAttribute('aria-disabled')) === null, 'publish never came back');
      api.sent.length = 0;
      await press();
      const sent = await sentBy(api);
      expect(sent === PUBLISHED, `a press on publish sent ${sent}`);
      return 'saved only, then a new press published';
    }
    expect(api.sent.join() === `save,${PUBLISHED}`, `a new press sent ${api.sent}`);
    return 'a new press after a clear second published';
  } finally {
    await context.close();
  }
}

async function recovered(browser, view, by, how, where) {
  const at = await open(browser, { ...view, touch: view.touch || by !== 'mouse', bare: by === 'bare tap' });
  const { context, page, api } = at;
  try {
    const press = async (id) => {
      const b = page.locator(id);
      if (by === 'count 0') return b.evaluate((el) => el.click());
      const r = await b.boundingBox();
      const x = r.x + r.width / 2;
      const y = r.y + r.height / 2;
      return by === 'mouse' ? page.mouse.click(x, y) : page.touchscreen.tap(x, y);
    };
    await breakSave(at);
    api.fail = false;
    api.sent.length = 0;
    if (how === 'retry') await press('#about-retry-save');
    else {
      await page.locator('#about-canvas [data-block]').first().focus();
      await page.keyboard.press('Delete');
    }
    await page.locator('#about-done').waitFor();
    await press('#about-done');
    await wait(300);
    expect(api.sent.join() === 'save', `inside the clear moment sent ${api.sent}`);
    if (where === 'preview') {
      if (view.phone) await page.locator('#about-more').click();
      await page.locator('#about-preview').click();
    }
    const id = where === 'preview' ? '#about-preview-publish' : '#about-done';
    await page.waitForFunction((s) => {
      const b = document.querySelector(s);
      return b && b.getAttribute('aria-disabled') !== 'true' && getComputedStyle(b).opacity === '1';
    }, id);
    await press(id);
    const sent = await sentBy(api);
    expect(sent === `save,${PUBLISHED}`, `the first press on a lit publish sent ${sent}`);
    return 'the first press on a lit publish published';
  } finally {
    await context.close();
  }
}

const merged = (page, x, y) =>
  page.evaluate(
    async ([left, top]) => {
      const fire = (type, detail, pointerType) =>
        document.elementFromPoint(left, top).dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: left, clientY: top, detail, pointerType }));
      for (const rest of [40, 0]) {
        fire('pointerdown', 0, 'touch');
        await new Promise((done) => setTimeout(done, 40));
        fire('pointerup', 0, 'touch');
        if (rest) await new Promise((done) => setTimeout(done, rest));
      }
      fire('click', 2, 'mouse');
    },
    [x, y]
  );

async function double(browser, view, by, then) {
  const at = await open(browser, { ...view, touch: view.touch || by !== 'mouse' });
  const { context, page, api } = at;
  try {
    await breakSave(at);
    api.fail = then === 'fails';
    api.saveMs = then === 'slow' ? SAVE_MS : 0;
    api.sent.length = 0;
    const r = await page.locator('#about-retry-save').boundingBox();
    const x = r.x + r.width / 2;
    const y = r.y + r.height / 2;
    const press = () => (by === 'mouse' ? page.mouse.click(x, y) : page.touchscreen.tap(x, y));
    if (by === 'mouse') await page.mouse.dblclick(x, y, { delay: 20 });
    else if (by === 'tap') {
      await press();
      await press();
    } else await merged(page, x, y);
    await wait(600);
    expect(api.sent.join() === 'save', `sent ${api.sent.join() || 'nothing'}`);
    if (then === 'fails') {
      api.fail = false;
      api.sent.length = 0;
      await press();
      await wait(300);
      expect(api.sent.join() === 'save', `a later press on retry sent ${api.sent.join() || 'nothing'}`);
    }
    await wait(CLEAR_MS + 300);
    api.sent.length = 0;
    await press();
    const sent = await sentBy(api);
    expect(sent === PUBLISHED, `a press on publish sent ${sent}`);
    return 'saved once, then a new press published';
  } finally {
    await context.close();
  }
}

async function doubleBeside(browser, view, by) {
  const at = await open(browser, { ...view, touch: view.touch || by !== 'mouse' });
  const { context, page, api } = at;
  try {
    let letGo;
    api.again = true;
    await breakSave(at);
    api.held = new Promise((done) => (letGo = done));
    api.fail = false;
    api.sent.length = 0;
    while (!api.sent.length) await wait(10);
    const r = await page.locator('#about-retry-save').boundingBox();
    const x = r.x + r.width / 2;
    const y = r.y + r.height / 2;
    if (by === 'mouse') await page.mouse.dblclick(x, y, { delay: 20 });
    else if (by === 'tap') {
      await page.touchscreen.tap(x, y);
      await page.touchscreen.tap(x, y);
    } else await merged(page, x, y);
    await wait(300);
    expect(api.sent.join() === 'save', `beside the automatic save sent ${api.sent}`);
    api.held = null;
    letGo();
    await wait(600);
    expect(['save', 'save,save'].includes(api.sent.join()), `sent ${api.sent}`);
    expect(await page.locator('#about-undo').count(), 'the editor closed');
    await wait(CLEAR_MS + 300);
    api.sent.length = 0;
    await (by === 'mouse' ? page.mouse.click(x, y) : page.touchscreen.tap(x, y));
    const sent = await sentBy(api);
    expect(sent === PUBLISHED, `a press on publish sent ${sent}`);
    return 'published nothing, then a new press published';
  } finally {
    await context.close();
  }
}

async function savedAgain(browser, view) {
  const at = await open(browser, view);
  const { context, page, api } = at;
  try {
    api.again = true;
    await breakSave(at);
    api.fail = false;
    api.sent.length = 0;
    await page.locator('#about-done').waitFor();
    await wait(CLEAR_MS + 300);
    expect(api.sent.join() === 'save', `with no press sent ${api.sent.join() || 'nothing'}`);
    api.sent.length = 0;
    await page.locator('#about-done').click();
    const sent = await sentBy(api);
    expect(sent === PUBLISHED, `a press on publish sent ${sent}`);
    return 'saved once by itself, then a press published';
  } finally {
    await context.close();
  }
}

async function doublePublish(browser, view, by, where) {
  const at = await open(browser, { ...view, touch: view.touch || by !== 'mouse' });
  const { context, page, api } = at;
  try {
    if (where === 'preview') {
      if (view.phone) await page.locator('#about-more').click();
      await page.locator('#about-preview').click();
    }
    api.sent.length = 0;
    api.publishMs = SAVE_MS;
    const r = await page.locator(where === 'preview' ? '#about-preview-publish' : '#about-done').boundingBox();
    const x = r.x + r.width / 2;
    const y = r.y + r.height / 2;
    if (by === 'mouse') await page.mouse.dblclick(x, y, { delay: 20 });
    else if (by === 'tap') {
      await page.touchscreen.tap(x, y);
      await page.touchscreen.tap(x, y);
    } else await merged(page, x, y);
    await wait(SAVE_MS + 600);
    const published = api.sent.filter((what) => what === 'publish').length;
    expect(published === 1, `published ${published} times`);
    return 'published once';
  } finally {
    await context.close();
  }
}

async function doubleEdit(browser, view) {
  const { context, page, api } = await open(browser, view);
  try {
    const r = await page.locator('#about-done').boundingBox();
    await page.reload({ waitUntil: 'domcontentloaded' });
    const e = await page.locator('#about-edit').boundingBox();
    const x = Math.max(r.x, e.x) + 8;
    const y = r.y + r.height / 2;
    expect(x < Math.min(r.x + r.width, e.x + e.width), 'publish is not where edit about was');
    api.sent.length = 0;
    await page.mouse.click(x, y);
    await page.locator('#about-done').waitFor();
    await page.mouse.down({ clickCount: 2 });
    await page.mouse.up({ clickCount: 2 });
    await wait(400);
    expect(await page.locator('#about-undo').count(), 'the editor closed');
    expect(!api.sent.length, `sent ${api.sent}`);
    await wait(SWAP_MS);
    await page.mouse.click(x, y);
    await wait(400);
    expect(!(await page.locator('#about-undo').count()), 'a new press on publish did nothing');
    return 'the second click did nothing, a new press worked';
  } finally {
    await context.close();
  }
}

async function mixed(browser, view, how) {
  const at = await open(browser, view);
  const { context, page, api } = at;
  try {
    await breakSave(at);
    api.fail = false;
    api.saveMs = SAVE_MS;
    api.sent.length = 0;
    const r = await page.locator('#about-retry-save').boundingBox();
    await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
    if (how === 'mouse held, enter tapped') {
      await page.mouse.down();
      await page.keyboard.press('Enter');
      await wait(CLEAR_MS + 800);
      await page.mouse.up();
    } else {
      await page.locator('#about-retry-save').click();
      if (view.phone) await page.locator('#about-more').click();
      await page.locator('#about-preview').click();
      await page.locator('#about-preview-publish').focus();
      for (let i = 0; i < 40; i += 1) {
        await page.keyboard.down('Enter');
        await wait(50);
      }
      expect(!api.sent.includes('publish'), 'a held key published');
      await page.keyboard.up('Enter');
    }
    await wait(400);
    expect(api.sent.join() === 'save', `sent ${api.sent}`);
    await wait(CLEAR_MS + 100);
    await page.locator(how === 'mouse held, enter tapped' ? '#about-done' : '#about-preview-publish').click();
    const sent = await sentBy(api);
    expect(sent === `save,${PUBLISHED}`, `a new press sent ${sent}`);
    return 'saved only, then a new press published';
  } finally {
    await context.close();
  }
}

async function ordinary(browser, view, by, when) {
  const at = await open(browser, { ...view, touch: view.touch || by === 'touch' });
  const { context, page, api } = at;
  try {
    let letGo;
    api.held = new Promise((done) => (letGo = done));
    const looks = () => page.locator('#about-done').evaluate((b) => [b.className, b.getAttribute('aria-disabled'), getComputedStyle(b).opacity].join('|'));
    await page.locator('#about-canvas [data-block]').first().focus();
    await page.keyboard.press('Delete');
    if (when === 'saving') while (!api.sent.length) await wait(10);
    await wait(100);
    expect(/\|\|1$/.test(await looks()), `publish looks off: ${await looks()}`);
    const r = await page.locator('#about-done').boundingBox();
    const x = r.x + r.width / 2;
    const y = r.y + r.height / 2;
    if (by === 'touch') await page.touchscreen.tap(x, y);
    else if (by === 'mouse') await page.mouse.click(x, y);
    else await page.locator('#about-done').press('Enter');
    await wait(300);
    expect(!api.sent.includes('publish'), 'published before the save was done');
    letGo();
    const sent = await sentBy(api);
    expect(sent === PUBLISHED, `sent ${sent}`);
    return 'saved once, then published';
  } finally {
    await context.close();
  }
}

async function words(browser, view) {
  const at = await open(browser, view);
  const { context, page, api } = at;
  const seen = (text) =>
    page.evaluate((word) => {
      const walk = document.createTreeWalker(document.querySelector('main > header'), NodeFilter.SHOW_TEXT);
      const out = [];
      while (walk.nextNode()) {
        const i = walk.currentNode.data.indexOf(word);
        const el = walk.currentNode.parentElement;
        if (i < 0 || el.className.includes('sr-only')) continue;
        const range = document.createRange();
        range.setStart(walk.currentNode, i);
        range.setEnd(walk.currentNode, i + word.length);
        const r = range.getBoundingClientRect();
        const top = (x) => el.contains(document.elementFromPoint(x, r.y + r.height / 2));
        const cut = el.scrollWidth > el.clientWidth && el.textContent === word;
        out.push(r.width > 0 && !cut && top(r.x + 1) && top(r.right - 1) && r.right <= el.getBoundingClientRect().right + 1);
      }
      return out.length === 1 && out[0];
    }, text);
  try {
    const row = () => page.evaluate(() => document.querySelector('main > header > div').getBoundingClientRect().height);
    const before = await boxes(page);
    api.fail = true;
    api.saveMs = 900;
    await page.locator('#about-canvas [data-block]').first().focus();
    await page.keyboard.press('Delete');
    await wait(200);
    expect(await seen('saving…'), 'saving… is cut');
    await page.waitForFunction(() => document.querySelector('#about-draft')?.textContent === 'not saved');
    await wait(100);
    expect(await seen('not saved'), 'not saved is cut');
    api.fail = false;
    api.saveMs = 0;
    api.publishFails = true;
    await page.locator('#about-retry-save').click();
    await wait(CLEAR_MS + 400);
    await page.locator('#about-done').click();
    await page.waitForFunction(() => document.querySelector('#about-draft')?.textContent.startsWith('not published'));
    await wait(100);
    expect(await seen('not published'), 'not published is cut');
    expect((await row()) === 64, `the row is ${await row()} high`);
    expect((await boxes(page)) === before, 'the row moved');
    return 'all three words read in full';
  } finally {
    await context.close();
  }
}

async function focus(browser, view) {
  const { context, page } = await open(browser, view);
  try {
    await page.locator('#about-save-preset').focus();
    await page.keyboard.press(ENGINE === 'webkit' ? 'Alt+Shift+Tab' : 'Shift+Tab');
    const out = await page.evaluate(() => {
      const b = document.activeElement;
      const own = getComputedStyle(b);
      const wrap = getComputedStyle(b.parentElement);
      return { id: b.id, ring: [own.outlineStyle, own.outlineWidth, own.outlineOffset], amber: [wrap.outlineStyle, wrap.outlineWidth, wrap.outlineOffset] };
    });
    expect(out.id === 'about-done', `focus is on ${out.id}`);
    expect(out.ring.join(' ') === 'solid 2px 2px' && out.amber.join(' ') === 'solid 2px 4px', JSON.stringify(out));
    return 'blue ring inside, amber outside';
  } finally {
    await context.close();
  }
}

(async () => {
  const browser = await playwright[ENGINE].launch();
  const shapes = (process.env.SHAPES || 'block,soft,bubble').split(',');
  const views = shapes.flatMap((shape) => [ENGINE === 'webkit' ? 774 : 768, 800, 1280, 390].map((width) => ({ shape, width, phone: width === 390, touch: false })));
  const jobs = [];
  for (const view of views) {
    const label = `${view.shape} ${view.width}`;
    for (const by of [...(view.phone ? [] : ['mouse']), 'touch', 'enter', 'assistive click']) for (const gap of [300, 800, 1500]) jobs.push([`${label}: ${by} twice, ${gap} ms apart`, () => twice(browser, view, by, gap)]);
    for (const by of [...(view.phone ? [] : ['mouse']), 'tap', 'merged tap'])
      for (const then of ENGINE === 'webkit' && by === 'tap' ? ['works', 'slow'] : ['works', 'slow', 'fails']) jobs.push([`${label}: double ${by} on retry, the save ${then === 'slow' ? 'is slow' : then}`, () => double(browser, view, by, then)]);
    for (const by of [...(view.phone ? [] : ['mouse']), 'tap', 'merged tap'])
      jobs.push([`${label}: double ${by} on retry beside the automatic save`, () => doubleBeside(browser, view, by)]);
    jobs.push([`${label}: a failed save is made again with no press`, () => savedAgain(browser, view)]);
    for (const by of [...(view.phone ? [] : ['mouse']), 'tap', 'merged tap'])
      for (const where of ['bar', 'preview']) jobs.push([`${label}: double ${by} on publish in the ${where}`, () => doublePublish(browser, view, by, where)]);
    if (!view.phone) jobs.push([`${label}: double click on edit about`, () => doubleEdit(browser, view)]);
    jobs.push([`${label}: enter held`, () => twice(browser, view, 'hold', 0)]);
    for (const how of ['mouse held, enter tapped', 'enter held in the preview']) jobs.push([`${label}: ${how}`, () => mixed(browser, view, how)]);
    for (const by of view.phone ? ['touch', 'enter'] : ['mouse', 'touch', 'enter'])
      for (const when of ['edit', 'saving']) jobs.push([`${label}: ${by} 100 ms after ${when === 'edit' ? 'an edit' : 'a save starts'}`, () => ordinary(browser, view, by, when)]);
    jobs.push([`${label}: focus on publish`, () => focus(browser, view)]);
    if (!view.phone) jobs.push([`${label}: save words`, () => words(browser, view)]);
  }
  for (const shape of shapes)
    for (const view of views.filter((v) => v.shape === shape).concat({ shape, width: 320, phone: true, touch: false }))
      for (const by of [...(view.phone ? [] : ['mouse']), 'tap', 'bare tap', 'count 0'])
        for (const how of ['retry', 'autosave'])
          for (const where of ['bar', 'preview']) jobs.push([`${shape} ${view.width}: ${by} in the ${where} after ${how}`, () => recovered(browser, view, by, how, where)]);
  const wanted = jobs.filter(([name]) => ONLY.test(name));
  expect(wanted.length, `no test is called ${ONLY}`);
  let failed = 0;
  await Promise.all(
    Array.from({ length: LANES }, async () => {
      while (wanted.length) {
        const [name, run] = wanted.shift();
        try {
          console.log(`PASS  ${name.padEnd(46)} ${await run()}`);
        } catch (e) {
          failed += 1;
          console.log(`FAIL  ${name.padEnd(46)} ${e.message.split('\n')[0]}`);
        }
      }
    })
  );
  await browser.close();
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
