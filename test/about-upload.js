const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINE = process.env.ENGINE || 'chromium';
const ONLY = new RegExp(process.env.ONLY || '');
const UID = '00000000-0000-0000-0000-000000000001';
const HELD_MS = Number(process.env.HELD || 1500);
const LANES = Number(process.env.LANES || 99);
const PIC = 'tttttttttt2';
const block = (id, col, kind = 'text') => ({
  id, kind, col, row: 1, w: 5, h: 4, phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '',
  font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', md: kind === 'text' ? 'words' : '', file: 0, bg: 0
});
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const until = async (cond, what) => {
  for (let i = 0; i < 400; i += 1) {
    if (await cond()) return;
    await wait(50);
  }
  throw new Error(`never: ${what}`);
};
const files = (doc) => (doc ? doc.blocks.map((b) => b.file).join() : 'none');

async function open(browser, phone) {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 }, hasTouch: phone, isMobile: phone, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  const host = new URL(BASE).host;
  await context.routeWebSocket(/.*/, () => {});
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const start = { cols: 16, pcols: 3, blocks: [block('tttttttttt1', 1), block(PIC, 6, 'image'), block('tttttttttt3', 11)] };
  const api = { live: start, draft: null, sent: [], uploadFails: false, publishFails: false, publishMs: 0 };
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const put = req.method() === 'PUT';
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    const page = (doc) => ({ ...doc, followers: 3, joined: null, avatar: null, socials: { layout: 'row', size: 'medium', links: [] } });
    const draft = () => ({ ...page(api.draft || api.live), changed: api.draft !== null && JSON.stringify(api.draft) !== JSON.stringify(api.live) });
    if (p === '/api/me') return json({ id: UID, name: 'billy', renamed_at: null, has_password: true, held: [], oauth_verified: true });
    if (p === '/api/users/billy') return json({ name: 'billy', bio: 'words', verified: true, avatar: null, presence: 'online', followers: 3 });
    if (p === '/api/users/billy/about-file' && put) {
      api.sent.push('upload');
      await wait(HELD_MS);
      await api.held;
      api.sent.push('uploaded');
      return api.uploadFails ? json({ error: 'down' }, 503) : json({ id: 77, type: 'image', src: '' });
    }
    if (p === '/api/users/billy/about-blocks' && put) {
      const { blocks, cols, pcols } = req.postDataJSON();
      api.draft = { blocks, cols, pcols };
      api.sent.push(`save ${files(api.draft)}`);
      return json(draft());
    }
    if (p === '/api/users/billy/about-blocks/publish') {
      api.sent.push('publishing');
      await wait(api.publishMs);
      if (api.publishFails) return json({ error: 'down' }, 503);
      api.live = api.draft || api.live;
      api.draft = null;
      api.sent.push('publish');
      return json({ ...page(api.live), changed: false });
    }
    if (p === '/api/users/billy/about-blocks/draft') return json(draft());
    if (p === '/api/users/billy/about-blocks/presets') return json({ slots: [start, null, null] });
    if (p === '/api/users/billy/about-blocks') return json(page(api.live));
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (['/api/following', '/api/groups', '/api/dms'].includes(p)) return json([]);
    return json(null, req.method() === 'GET' ? 404 : 403);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(`${BASE}/profile/billy`, { waitUntil: 'domcontentloaded' });
  await page.locator('#about-edit').click();
  await page.locator(`#about-canvas [data-block="${PIC}"]`).waitFor();
  await wait(700);
  return { context, page, api, phone };
}

const upload = async ({ page, api }) => {
  await page.evaluate(async (id) => {
    const canvas = document.createElement('canvas');
    canvas.width = 60;
    canvas.height = 40;
    canvas.getContext('2d').fillRect(0, 0, 60, 40);
    const blob = await new Promise((done) => canvas.toBlob(done, 'image/png'));
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([blob], 'p.png', { type: 'image/png' }));
    const el = document.querySelector(`#about-canvas [data-block="${id}"]`);
    for (const type of ['dragover', 'drop']) el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
  }, PIC);
  await until(() => api.sent.includes('upload'), 'the upload started');
};
const editText = async ({ page, api }) => {
  await page.locator('#about-canvas [data-block="tttttttttt3"] > [role=button]').focus();
  await page.keyboard.press('Delete');
  await until(() => api.draft, 'the edit was saved');
  await until(async () => (await page.locator('#about-done').textContent()) === 'publish', 'publish is on');
};
const ringed = ({ page }) => page.locator(`#about-canvas [data-block="${PIC}"] :is([data-upload-phase]:not([data-upload-phase="done"]), img[src^="blob:"])`).count();
const discard = async ({ page, phone }) => {
  await page.locator(phone ? '#about-more' : '#about-save-preset').click();
  await page.locator('#about-discard').click();
  await page.locator('#about-discard-confirm').getByRole('button', { name: 'discard', exact: true }).click();
};
const turn = async ({ page, phone }) => {
  await page.setViewportSize(phone ? { width: 844, height: 390 } : { width: 700, height: 800 });
  await until(async () => (await page.locator('#phone-profile-bar').count()) === (phone ? 0 : 1), 'the other layout is up');
  await page.locator('#about-done').waitFor();
};
const waiting = async ({ page }) => {
  const [busy, off] = await page.locator('#about-done').evaluate((el) => [el.getAttribute('aria-busy'), el.disabled]);
  expect(busy === 'true' && off, `publish can be pressed again: busy ${busy}, off ${off}`);
};
const showsNew = async ({ page }, left) => {
  if (left) await page.goto(`${BASE}/profile/billy`);
  await page.locator('#profile-billy').waitFor();
  const words = (await page.locator('#profile-billy').innerText()).split('words').length - 1;
  expect(words === 1, `the page from before is shown: ${words} texts, not 1`);
};
const closed = ({ page }) => until(async () => (await page.locator('#about-editor').count()) === 0, 'the editor closed');

const tests = {
  'publish waits for the picture': async (at) => {
    await editText(at);
    await upload(at);
    await at.page.locator('#about-done').click();
    await wait(200);
    if (!at.phone) expect((await at.page.locator('#about-done').textContent()) === 'publishing…', 'publish does not say publishing…');
    expect(!at.api.sent.includes('publish'), `published before the picture was there: ${at.api.sent}`);
    await closed(at);
    expect(files(at.api.live) === '0,77' && at.api.draft === null, `live ${files(at.api.live)}, draft ${files(at.api.draft)}`);
  },
  'a picture lands in the draft after leaving': async (at) => {
    await upload(at);
    await at.page.locator(at.phone ? '#phone-back' : '#home').first().click();
    await closed(at);
    await until(() => at.api.sent.includes('uploaded'), 'the upload ended');
    await wait(1000);
    expect(files(at.api.draft) === '0,77,0', `draft ${files(at.api.draft)}`);
    expect(files(at.api.live) === '0,0,0', `live ${files(at.api.live)}`);
    expect((await at.page.locator('[role=dialog]:not([inert]), [role=alertdialog]').count()) === 0, 'a dialog opened');
  },
  'a failed upload stops one press, not the next': async (at) => {
    at.api.uploadFails = true;
    await editText(at);
    await upload(at);
    await at.page.locator('#about-done').click();
    await until(async () => (await at.page.locator('body').textContent()).includes('not published: upload failed'), 'the failure is said');
    expect(!at.api.sent.includes('publish'), 'published without the picture');
    if (at.phone) await at.page.locator('#about-status-notice button').last().click();
    await until(async () => !(await at.page.locator('#about-done').isDisabled()), 'publish is back');
    await at.page.locator('#about-done').click();
    await closed(at);
    expect(files(at.api.live) === '0,0', `live ${files(at.api.live)}`);
  },
  'done with a picture on its way keeps it as a draft': async (at) => {
    await upload(at);
    expect((await at.page.locator('#about-done').textContent()) === 'done', 'the button is not done');
    await at.page.locator('#about-done').click();
    await closed(at);
    expect(!at.api.sent.includes('publish'), 'done published');
    expect(files(at.api.draft) === '0,77,0', `draft ${files(at.api.draft)}`);
  },
  'a discarded picture goes away and never goes live': async (at) => {
    let letGo;
    at.api.held = new Promise((done) => (letGo = done));
    await editText(at);
    await upload(at);
    await until(async () => (await ringed(at)) > 0, 'the preview shows');
    await discard(at);
    await until(async () => (await ringed(at)) === 0, 'the discarded preview goes while its upload is on its way');
    await editText(at);
    await at.page.locator('#about-done').click();
    await closed(at);
    expect(!at.api.sent.includes('uploaded'), 'publish waited for the discarded picture');
    letGo();
    await until(() => at.api.sent.includes('uploaded'), 'the upload ended');
    await wait(1000);
    expect(files(at.api.live) === '0,0' && at.api.draft === null, `live ${files(at.api.live)}, draft ${files(at.api.draft)}`);
  },
  'a discarded picture that fails says nothing, the next one lands': async (at) => {
    at.api.uploadFails = true;
    await editText(at);
    await upload(at);
    await discard(at);
    await until(() => at.api.sent.includes('uploaded'), 'the upload ended');
    await wait(500);
    expect((await ringed(at)) === 0, 'the discarded upload shows');
    expect(!(await at.page.locator('body').textContent()).includes('upload failed'), 'a failure is said');
    at.api.uploadFails = false;
    at.api.sent.length = 0;
    await upload(at);
    await until(() => files(at.api.draft) === '0,77,0', 'the next picture lands');
  },
  'turning while publish waits for the picture': async (at) => {
    await editText(at);
    await upload(at);
    await at.page.locator('#about-done').click();
    await turn(at);
    await waiting(at);
    expect(!at.api.sent.includes('publishing'), `published before the picture was there: ${at.api.sent}`);
    await closed(at);
    expect(at.api.sent.filter((what) => what === 'publish').length === 1, `sent ${at.api.sent}`);
    expect(files(at.api.live) === '0,77' && at.api.draft === null, `live ${files(at.api.live)}, draft ${files(at.api.draft)}`);
    await showsNew(at, at.phone);
  },
  'turning while publish is on its way shows the new page': async (at) => {
    at.api.publishMs = HELD_MS;
    await editText(at);
    await at.page.locator('#about-done').click();
    await until(() => at.api.sent.includes('publishing'), 'publish went out');
    await turn(at);
    await closed(at);
    await showsNew(at, at.phone);
    await at.page.locator('#about-edit').click();
    await at.page.locator('#about-canvas [data-block]').first().waitFor();
    expect((await at.page.locator('#about-done').textContent()) === 'done', 'the next edit does not start fresh');
    expect(!(await at.page.locator('#about-done').isDisabled()), 'the next edit cannot be closed');
  },
  'a publish that fails after turning says so': async (at) => {
    at.api.publishMs = HELD_MS;
    at.api.publishFails = true;
    await editText(at);
    await at.page.locator('#about-done').click();
    await until(() => at.api.sent.includes('publishing'), 'publish went out');
    await turn(at);
    await waiting(at);
    await until(async () => (await at.page.locator('body').textContent()).includes('not published: '), 'the failure is said');
    if (!at.phone) await at.page.locator('#about-status-notice button').last().click();
    at.api.publishFails = false;
    await until(async () => !(await at.page.locator('#about-done').isDisabled()), 'publish is back');
    await at.page.locator('#about-done').click();
    await closed(at);
    expect(files(at.api.live) === '0,0', `live ${files(at.api.live)}`);
    await showsNew(at, !at.phone);
  },
  'a loaded preset drops the picture on its way': async (at) => {
    await upload(at);
    await at.page.locator('#about-settings').click();
    await at.page.locator('#about-preset-1').click();
    await at.page.locator('#about-settings-done').click();
    await wait(100);
    expect(!at.api.sent.includes('uploaded') && (await ringed(at)) === 0, 'the preview stays on the preset');
    await until(() => at.api.sent.includes('uploaded'), 'the upload ended');
    await wait(1000);
    expect(files(at.api.draft) === '0,0,0', `draft ${files(at.api.draft)}`);
  }
};

(async () => {
  const browser = await playwright[ENGINE].launch();
  const jobs = [false, true].flatMap((phone) => Object.entries(tests).map(([name, run]) => [`${phone ? 'phone' : 'desktop'}: ${name}`, phone, run])).filter(([name]) => ONLY.test(name));
  expect(jobs.length, `no test is called ${ONLY}`);
  let failed = 0;
  const next = async () => {
    while (jobs.length) {
      const [name, phone, run] = jobs.shift();
      const at = await open(browser, phone).catch((e) => ({ broken: e }));
      try {
        if (at.broken) throw at.broken;
        await run(at);
        console.log(`PASS  ${name}`);
      } catch (e) {
        failed += 1;
        console.log(`FAIL  ${name}: ${e.message.split('\n')[0]}`);
      } finally {
        await at.context?.close();
      }
    }
  };
  await Promise.all(Array.from({ length: LANES }, next));
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
