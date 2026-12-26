const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'https://127.0.0.1').replace(/\/$/, '');
const ENGINE = process.env.ENGINE || 'chromium';
const ONLY = new RegExp(process.env.ONLY || '');
const SHOTS = process.env.SHOTS || '';
const FULL = 10000;
const PAGE_BYTES = 300000;
const TAGS = '<p></p>'.length;
const SAID = 'too long';
const LETTER = 'あ';
const BLOCKS = 10;
const FITS = Math.floor((PAGE_BYTES - (BLOCKS - 1) * (FULL * 3 + TAGS) - TAGS) / 3);
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const block = (n, md) => ({
  id: `b${n}`, kind: 'text', col: 1 + (n % 4) * 4, row: 1 + Math.floor(n / 4) * 4, w: 4, h: 4, phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '',
  font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', md, file: 0, bg: 0
});
const page = (last) => ({ blocks: Array.from({ length: BLOCKS }, (_, n) => block(n, LETTER.repeat(n === BLOCKS - 1 ? last : FULL))), cols: 16 });

const long = LETTER.repeat(FULL);
const small = LETTER.repeat(2200);
const mixed = (smalls) => ({ blocks: [long, ...Array(smalls).fill(small)].map((md, n) => block(n, md)), cols: 16 });

async function run(browser, shape, phone, nth) {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 }, hasTouch: phone, isMobile: phone, serviceWorkers: 'block', reducedMotion: 'reduce', ignoreHTTPSErrors: true });
  context.setDefaultTimeout(60000);
  await context.addInitScript((s) => localStorage.setItem('settings.shape', JSON.stringify(s)), shape);
  await context.route((url) => url.host !== new URL(BASE).host, (route) => route.abort());
  try {
    const name = `c${Date.now().toString(36).slice(-7)}${nth}`;
    const about = `${BASE}/api/users/${name}/about-blocks`;
    const call = async (method, url, data) => {
      const res = await context.request.fetch(url, { method, data });
      expect(res.ok(), `${method} ${url}: ${res.status()}`);
      return res.json();
    };
    await call('POST', `${BASE}/api/signup`, { name, password: 'test-pass-1!' });
    const fine = await call('PUT', about, page(FITS));
    expect(fine.cut === false, `a page at the limit says cut ${fine.cut}`);
    const tab = await context.newPage();
    const press = (id) => (phone ? tab.locator(id).tap() : tab.locator(id).click());
    const answers = [];
    tab.on('response', async (res) => {
      if (res.url() === about && res.request().method() === 'PUT' && res.ok()) answers.push((await res.json()).cut);
    });
    await tab.goto(`${BASE}/profile/${name}`, { waitUntil: 'domcontentloaded' });
    await press('#about-edit');
    await tab.locator('#about-undo').waitFor();
    const note = tab.getByText(SAID, { exact: true });
    const seen = () => note.evaluateAll((all) => all.some((e) => e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && e.getBoundingClientRect().width > 40 && e.scrollWidth <= e.clientWidth + 1));
    const boxes = () =>
      tab.evaluate(() =>
        ['#phone-back', '#profile-picture', '#profile-title', '#notifications', '#about-undo', '#about-redo', '#about-preview', '#about-more', '#about-done', '#about-save-preset', '#about-add', '#phone-profile-bar', '#about-canvas', ...Array.from({ length: 9 }, (_, n) => `#about-canvas [data-block="b${n}"]`)]
          .map((s) => {
            const r = document.querySelector(s)?.getBoundingClientRect();
            return r ? [s, r.x, r.y, r.width, r.height].join(' ') : `${s} none`;
          })
          .join('\n')
      );
    await tab.waitForTimeout(1000);
    expect(!(await seen()), 'the notice shows on a page that fits');
    const before = await boxes();
    const atEnd = async (type) => {
      await tab.locator(`#about-canvas [data-block="b${BLOCKS - 1}"] > [role=button]`).focus();
      await tab.keyboard.press('Enter');
      await tab.locator(`#about-modal-ink-b${BLOCKS - 1}-md`).focus();
      await tab.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End');
      await type();
      await press('#about-modal-close');
    };
    await atEnd(() => tab.keyboard.insertText(LETTER));
    const until = async (cond, what) => {
      for (let i = 0; i < 300; i += 1) {
        if (await cond()) return;
        await tab.waitForTimeout(100);
      }
      throw new Error(`never: ${what}`);
    };
    await until(async () => answers.at(-1) === true && (await seen()), `the notice, the saves said ${answers}`);
    await tab.evaluate(() => scrollTo(0, 0));
    expect((await boxes()) === before, 'something moved when the notice came');
    if (SHOTS) await tab.screenshot({ path: `${SHOTS}/notice-${shape}-${phone ? 'phone' : '1280'}-${ENGINE}.png` });
    if (phone) {
      for (const y of [0, 300, 900]) {
        await tab.evaluate((to) => scrollTo(0, to), y);
        await tab.waitForTimeout(200);
        const strip = await tab.evaluate(() => {
          const label = document.querySelector('#about-too-long').getBoundingClientRect();
          const bar = document.querySelector('#phone-profile-bar').getBoundingClientRect();
          const row = label.top + label.height / 2;
          const over = Array.from({ length: Math.floor(innerWidth / 4) }, (_, n) => document.elementFromPoint(n * 4 + 1, row));
          return { near: label.top - bar.bottom <= 2, open: over.filter((e) => e?.closest('#about-editor')).length };
        });
        expect(strip.near && strip.open === 0, `scrolled ${y}: the page shows beside the notice at ${strip.open} places`);
        if (y === 0) continue;
        const { top, words } = await tab.evaluate(() => {
          const r = document.querySelector('#about-too-long').getBoundingClientRect();
          const crosses = (e) => e.getBoundingClientRect().top < r.top && e.getBoundingClientRect().bottom > r.bottom;
          const texts = [...document.querySelectorAll('#about-canvas [data-block]')].filter((e) => crosses(e) && crosses(e.querySelector('.about-md')));
          return { top: r.top, words: texts.length };
        });
        expect(words > 0, `scrolled ${y}: no words are under the notice`);
        const shot = async (opacity) => {
          await tab.locator('#about-canvas').evaluate((e, o) => (e.style.opacity = o), opacity);
          return tab.screenshot({ clip: { x: 0, y: Math.ceil(top), width: 370, height: 10 }, animations: 'disabled' });
        };
        const bare = await shot('0');
        expect(bare.equals(await shot('')), `scrolled ${y}: the words of the page show through the notice`);
      }
      const step = (what) => tab.locator(`#about-${what}`).evaluate((e) => e.click());
      await step('undo');
      await until(async () => answers.at(-1) === false && !(await seen()), 'the notice going away on a scrolled page');
      await tab.waitForTimeout(500);
      expect(await tab.evaluate(() => scrollY > 0), 'the page is not scrolled');
      const far = await boxes();
      await step('redo');
      await until(async () => answers.at(-1) === true && (await seen()), 'the notice coming back on a scrolled page');
      expect((await boxes()) === far, 'something moved on a scrolled page when the notice came');
      await step('undo');
      await until(async () => answers.at(-1) === false && !(await seen()), 'the notice going away again on a scrolled page');
      expect((await boxes()) === far, 'something moved on a scrolled page when the notice went');
      await step('redo');
      await until(async () => answers.at(-1) === true && (await seen()), 'the notice coming back again on a scrolled page');
      await tab.evaluate(() => scrollTo(0, 0));
    }
    await press('#about-undo');
    await until(async () => answers.at(-1) === false && !(await seen()), `the notice going away, the saves said ${answers}`);
    expect((await boxes()) === before, 'something moved when the notice went');
    await press('#about-redo');
    await until(async () => answers.at(-1) === true && (await seen()), 'the notice coming back');
    await atEnd(() => tab.keyboard.press('Backspace'));
    await until(async () => answers.at(-1) === false && !(await seen()), 'the notice going away when the letter is deleted');
    await tab.evaluate(() => scrollTo(0, 0));
    expect((await boxes()) === before, 'something moved when the letter was deleted');
    await press('#about-undo');
    await until(async () => answers.at(-1) === true && (await seen()), 'the notice coming back with the letter');
    expect((await boxes()) === before, 'something moved when the letter came back');
    let free;
    const line = new Promise((done) => (free = done));
    await tab.route(about, async (route) => {
      if (route.request().method() === 'PUT') await line;
      await route.continue();
    });
    const saving = () => tab.getByText('saving…', { exact: true }).evaluateAll((all) => all.some((e) => e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && e.scrollWidth <= e.clientWidth + 1));
    const noted = answers.length;
    await press('#about-undo');
    if (phone) {
      await tab.waitForTimeout(1500);
      expect(await seen(), 'the notice is gone before the save has ended');
    } else await until(async () => (await saving()) && !(await seen()), 'saving… while the page is too long');
    expect(answers.length === noted, 'the save was not held');
    expect((await boxes()) === before, 'something moved while the page was saved');
    if (SHOTS) await tab.screenshot({ path: `${SHOTS}/saving-${shape}-${phone ? 'phone' : '1280'}-${ENGINE}.png` });
    free();
    await until(async () => answers.at(-1) === false && !(await seen()) && !(await saving()), 'the notice going away after the held save');
    await tab.unroute(about);
    await press('#about-redo');
    await until(async () => answers.at(-1) === true && (await seen()), 'the notice coming back after the held save');
    const said = async (what) => (await tab.locator(what).count()) > 0 && (await tab.locator(what).innerText());
    const down = (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"down"}' });
    const saves = (route) => (route.request().method() === 'PUT' ? down(route) : route.continue());
    await tab.route(about, saves);
    await press('#about-undo');
    await tab.locator('#about-retry-save').waitFor();
    expect(phone ? await seen() : !(await seen()), 'a failed save says the wrong words');
    await press('#about-redo');
    const failed = answers.length;
    await tab.unroute(about, saves);
    await tab.evaluate(() => document.querySelector('#about-retry-save')?.click());
    await until(async () => answers.length > failed && answers.at(-1) === true && (await seen()) && (await tab.locator('#about-retry-save').count()) === 0, 'the notice coming back after a failed save');
    expect((await boxes()) === before, 'something moved after a failed save');
    let refusing = true;
    let go;
    const gate = new Promise((done) => (go = done));
    await tab.route(`${about}/publish`, async (route) => {
      if (refusing) return down(route);
      await gate;
      return route.continue();
    });
    await press('#about-done');
    if (phone) {
      await until(async () => /not published/.test(await said('#about-status-notice')), 'the sheet of a failed publish');
      await press('#about-status-notice-ok');
      await tab.locator('#about-status-notice').waitFor({ state: 'detached' });
    } else await until(async () => /^not published/.test(await said('#about-draft')) && !(await seen()), 'the words of a failed publish');
    refusing = false;
    const publishing = tab.waitForResponse((res) => res.url() === `${about}/publish` && res.ok());
    publishing.catch(() => undefined);
    if (phone) await until(seen, 'the notice after the sheet of a failed publish');
    await press('#about-done');
    if (!phone) await until(seen, 'the notice coming back after a failed publish');
    go();
    expect((await (await publishing).json()).cut === true, 'the answer of the publish does not say cut');
    await tab.locator('#about-edit').waitFor();
    const live = await call('GET', about);
    expect(!('cut' in live), 'the public answer has the new field');
    const texts = live.blocks.map((b) => b.html);
    expect(texts.every((html) => /^<p>あ+(…)?<\/p>$/.test(html)) && texts.some((html) => html.endsWith('…</p>')), 'the cut text has no dots');
    await tab.goto(`${BASE}/about-me/${name}`, { waitUntil: 'domcontentloaded' });
    const words = tab.locator(`#about-${name}-b0 .about-md`);
    await words.waitFor();
    expect((await words.innerText()).trim().endsWith('あ…'), 'the visitor sees no dots');
    if (SHOTS) {
      await words.evaluate((e) => scrollTo(0, scrollY + e.getBoundingClientRect().bottom - innerHeight * 0.6));
      await tab.screenshot({ path: `${SHOTS}/visitor-${shape}-${phone ? 'phone' : '1280'}-${ENGINE}.png` });
    }
    const bytes = (md) => Buffer.byteLength(md) + TAGS;
    const smalls = Math.floor((PAGE_BYTES - bytes(long)) / bytes(small));
    const over = bytes(long) + (smalls + 1) * bytes(small) - PAGE_BYTES;
    for (const more of [0, 1]) {
      const sent = await call('POST', `${about}/publish`, mixed(smalls + more));
      const draft = await call('GET', `${about}/draft`);
      expect(sent.cut === (more === 1) && draft.cut === (more === 1), `${more ? over : 0} bytes over, the publish says cut ${sent.cut} and the draft ${draft.cut}`);
      await tab.goto(`${BASE}/about-me/${name}`, { waitUntil: 'domcontentloaded' });
      await words.waitFor();
      const shown = await tab.locator('.about-md').evaluateAll((all) => all.map((e) => e.textContent.trim()));
      expect(shown.length === smalls + more + 1 && shown.slice(1).every((text) => text === small), 'a small text is not whole');
      const lost = FULL - shown[0].replace('…', '').length;
      expect(shown[0].endsWith('…') === (more === 1), `the long text ends in ${shown[0].slice(-3)}`);
      expect(more ? lost > 0 && lost <= over / 3 + 5 : lost === 0, `the page is ${more ? over : 0} bytes over and the long text lost ${lost} letters`);
    }
  } finally {
    await context.close();
  }
}

(async () => {
  const browser = await playwright[ENGINE].launch(process.env.CHROMIUM && ENGINE === 'chromium' ? { executablePath: process.env.CHROMIUM } : {});
  let failed = 0;
  let nth = 0;
  try {
    for (const shape of ['bubble', 'block'])
      for (const phone of [false, true]) {
        const name = `${shape} ${phone ? 'phone' : 'desktop'}: a page too long says so to its owner and ends in dots`;
        nth += 1;
        if (!ONLY.test(name)) continue;
        try {
          await run(browser, shape, phone, nth);
          console.log(`ok   ${ENGINE} ${name}`);
        } catch (err) {
          failed += 1;
          console.log(`FAIL ${ENGINE} ${name}: ${err.message.split('\n')[0]}`);
        }
      }
  } finally {
    await browser.close();
  }
  process.exit(failed ? 1 : 0);
})();
