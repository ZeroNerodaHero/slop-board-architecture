const playwright = require('playwright');
const BASE = (process.env.BASE_URL || 'https://127.0.0.1').replace(/\/$/, '');
const ENGINE = process.env.ENGINE || 'chromium';
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 4);
const INK = '#about-modal-ink-b0-md';
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const block = (md) => ({
  id: 'b0', kind: 'text', col: 1, row: 1, w: 16, h: 8, phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '',
  font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', md, file: 0, bg: 0
});

async function join(browser, lane) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const name = `w${Date.now().toString(36).slice(-7)}${lane}`;
  const res = await context.request.post(`${BASE}/api/signup`, { data: { name, password: 'test-pass-1!' } });
  expect(res.ok(), `sign up: ${res.status()}`);
  const user = { name, state: await context.storageState() };
  await context.close();
  return user;
}

async function edit(browser, { name, state }, phone, md, act) {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 }, hasTouch: phone, isMobile: phone, serviceWorkers: 'block', reducedMotion: 'reduce', ignoreHTTPSErrors: true, storageState: state });
  context.setDefaultTimeout(30000);
  try {
    const about = `${BASE}/api/users/${name}/about-blocks`;
    const call = async (method, url, data) => {
      const res = await context.request.fetch(url, { method, data });
      expect(res.ok(), `${method} ${url}: ${res.status()}`);
      return res.json();
    };
    await call('PUT', about, { blocks: [block(md)], cols: 16 });
    const page = await context.newPage();
    await page.goto(`${BASE}/profile/${name}`, { waitUntil: 'domcontentloaded' });
    await page.locator('#about-edit').click();
    await page.locator('#about-canvas [data-block="b0"] > [role=button]').focus();
    await page.keyboard.press('Enter');
    await page.locator(INK).waitFor();
    const caret = (word, from) =>
      page.evaluate(
        ([where, text, at]) => {
          const el = document.querySelector(where);
          el.focus();
          const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          for (let t = walk.nextNode(); t; t = walk.nextNode()) {
            const i = t.data.indexOf(text);
            if (i >= 0) return getSelection().collapse(t, i + (at ?? text.length));
          }
          throw new Error(`no ${text}`);
        },
        [INK, word, from]
      );
    const seen = await page.locator(INK).innerText();
    const saves = [];
    page.on('response', (res) => {
      if (res.url() === about && res.request().method() === 'PUT' && res.ok()) saves.push(res.request().postDataJSON().blocks[0].md);
    });
    const want = await act({ page, caret, seen });
    await page.locator('#about-modal-close').click();
    const end = Date.now() + 15000;
    const saved = async () => (await call('GET', `${about}/draft`)).blocks[0].md;
    while (want !== md && !saves.includes(want) && Date.now() < end) await page.waitForTimeout(100);
    if (want === md) await page.waitForTimeout(1500);
    const draft = await saved();
    expect(draft === want, `saved ${JSON.stringify(draft)}, not ${JSON.stringify(want)}`);
    await call('POST', `${about}/publish`);
    return (await call('GET', about)).blocks[0].html;
  } finally {
    await context.close();
  }
}

const CASES = [];
const HEADS = [
  ['# My **best** friends', 'My best friends', '<h2>My <strong>best</strong> friends x</h2>'],
  ['### *My* {lg|best} friends', 'My best friends', '<h3><em>My</em> <span data-size="lg">best</span> friends x</h3>'],
  ['## ~~My~~ [best](https://x.example/a) friends', 'My best friends', '<h2><s>My</s> <a href="https://x.example/a">best</a> friends x</h2>']
];
for (const phone of [false, true])
  for (const [md, words, html] of HEADS)
    CASES.push([
      `${phone ? 'phone' : 'desktop'}: typing in ${md}`,
      async (browser, user) => {
        const page = await edit(browser, user, phone, md, async ({ page, caret, seen }) => {
          expect(seen.trim() === words, `the editor shows ${JSON.stringify(seen)}`);
          await caret(' friends');
          await page.keyboard.type(' x');
          return `${md} x`;
        });
        expect(page === html, `the page has ${page}`);
      }
    ]);
for (const [md, last, act, want, html] of [
  ['# My **best** friends', ' friends', 'two', '# My **best** friends\n\n**two**', '<h2>My <strong>best</strong> friends</h2><p><strong>two</strong></p>'],
  ['# My **best**', 'best', 'two', '# My **best**\n\n**two**', '<h2>My <strong>best</strong></h2><p><strong>two</strong></p>'],
  ['## **Best friends**', 'friends', 'two', '## **Best friends**\n\n**two**', '<h2><strong>Best friends</strong></h2><p><strong>two</strong></p>']
])
  for (const paste of [false, true])
    CASES.push([
      `${paste ? 'a line pasted' : 'enter'} at the end of ${md} is no heading`,
      async (browser, user) => {
        const page = await edit(browser, user, false, md, async ({ page, caret }) => {
          await caret(last);
          if (paste)
            await page.evaluate(
              ([where, text]) => {
                const data = new DataTransfer();
                data.setData('text/plain', text);
                document.querySelector(where).dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
              },
              [INK, `\n${act}`]
            );
          else {
            await page.keyboard.press('Enter');
            await page.keyboard.type(act);
          }
          return want;
        });
        expect(page === html, `the page has ${page}`);
      }
    ]);

const SIZED = [
  '{lg|summer holidays}',
  '{lg|{lg|summer holidays}}',
  '{2xl|{sm|{lg|summer holidays}}}',
  '{lg|**summer holidays**}',
  '{lg|summer **holidays** now}',
  '{lg|[summer holidays](https://x.example/a)}',
  '**summer holidays**',
  '[summer holidays](https://x.example/a)',
  '# My *summer holidays*',
  '- {lg|summer holidays}\n- two',
  'one\n{lg|summer holidays}\ntwo'
];
for (const phone of [false, true])
  for (const md of phone ? SIZED.slice(0, 3) : SIZED)
    for (const back of [true, false])
      CASES.push([
        `${phone ? 'phone' : 'desktop'}: enter and then ${back ? 'backspace' : 'delete'} in ${JSON.stringify(md)}`,
        async (browser, user) => {
          await edit(browser, user, phone, md, async ({ page, caret }) => {
            await caret('summer');
            await page.keyboard.press('Enter');
            if (!back) await caret('summer');
            await page.keyboard.press(back ? 'Backspace' : 'Delete');
            await page.keyboard.type('s');
            return md.replace('summer', 'summers');
          });
        }
      ]);

(async () => {
  const browser = await playwright[ENGINE].launch(process.env.CHROMIUM && ENGINE === 'chromium' ? { executablePath: process.env.CHROMIUM } : {});
  const todo = CASES.filter(([name]) => ONLY.test(name));
  let failed = 0;
  const lane = async (_, i) => {
    const user = await join(browser, i);
    for (let next = todo.shift(); next; next = todo.shift()) {
      const [name, run] = next;
      try {
        await run(browser, user);
        console.log(`ok   ${ENGINE} ${name}`);
      } catch (err) {
        failed += 1;
        console.log(`FAIL ${ENGINE} ${name}: ${err.message.split('\n')[0]}`);
      }
    }
  };
  await Promise.all(Array.from({ length: LANES }, lane));
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
