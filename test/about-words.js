const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'https://127.0.0.1').replace(/\/$/, '');
const ENGINE = process.env.ENGINE || 'chromium';
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 4);
const ACCOUNTS = 3;
const [PART, PARTS] = (process.env.PART || '1/1').split('/').map(Number);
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

const pressAll = async (page, keys) => {
  for (const key of keys) await page.keyboard.press(key);
};

async function drag(page, from, to) {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.move(from[0] + 12, from[1], { steps: 6 });
  await page.mouse.move(...to, { steps: 10 });
  await page.waitForTimeout(300);
  await page.mouse.up();
}

async function edit(browser, { name, state }, phone, md, act, field = 'md') {
  const ink = `#about-modal-ink-b0-${field}`;
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 }, hasTouch: phone, isMobile: phone, serviceWorkers: 'block', reducedMotion: 'reduce', ignoreHTTPSErrors: true, storageState: state });
  context.setDefaultTimeout(30000);
  const refused = new Set();
  try {
    const about = `${BASE}/api/users/${name}/about-blocks`;
    const call = async (method, url, data) => {
      const res = await context.request.fetch(url, { method, data });
      expect(res.ok(), `${method} ${url}: ${res.status()}`);
      return res.json();
    };
    await call('PUT', about, { blocks: [field === 'md' ? block(md) : { ...block(''), kind: 'heading', title: 'one', [field]: md }], cols: 16 });
    const page = await context.newPage();
    page.on('response', (res) => {
      if (res.status() === 429) refused.add(new URL(res.url()).pathname);
    });
    await page.goto(`${BASE}/profile/${name}`, { waitUntil: 'domcontentloaded' });
    await page.locator('#about-edit').click();
    await page.locator('#about-canvas [data-block="b0"] > [role=button]').focus();
    await page.keyboard.press('Enter');
    await page.locator(ink).waitFor();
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
        [ink, word, from]
      );
    const seen = await page.locator(ink).innerText();
    const saves = [];
    page.on('response', (res) => {
      if (res.url() === about && res.request().method() === 'PUT' && res.ok()) saves.push(res.request().postDataJSON().blocks[0][field]);
    });
    const want = await act({ page, caret, seen });
    await page.locator('#about-modal-close').click();
    const end = Date.now() + 15000;
    const saved = async () => (await call('GET', `${about}/draft`)).blocks[0][field];
    while (want !== md && !saves.includes(want) && Date.now() < end) await page.waitForTimeout(100);
    if (want === md) await page.waitForTimeout(1500);
    const draft = await saved();
    expect(draft === want, `saved ${JSON.stringify(draft)}, not ${JSON.stringify(want)}`);
    await call('POST', `${about}/publish`);
    return (await call('GET', about)).blocks[0][field === 'md' ? 'html' : field];
  } catch (err) {
    if (refused.size > 0) err.message = `the server said too many requests for ${[...refused].join(' ')}: ${err.message}`;
    throw err;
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

for (const phone of [false, true])
  CASES.push([
    `${phone ? 'phone' : 'desktop'}: a link may end in a bracket, typed and opened again`,
    async (browser, user) => {
      const to = 'https://x.example/Mercury_(planet)';
      const link = `[mercury](${to})`;
      const html = `one <a href="${to}">mercury</a> and (<a href="${to}">${to}</a>)`;
      const typed = await edit(browser, user, phone, 'one', async ({ page, caret }) => {
        await caret('one');
        await page.keyboard.type(` ${link} and (${to})`);
        return `one ${link} and (${to})`;
      });
      expect(typed === `<p>${html}</p>`, `the page has ${typed}`);
      const again = await edit(browser, user, phone, `one ${link} now`, async ({ page, caret, seen }) => {
        const drawn = await page.locator(`${INK} a`).evaluateAll((all) => all.map((a) => a.getAttribute('href')).join());
        expect(drawn === to && seen.trim() === 'one mercury now', `the editor has ${JSON.stringify(seen)} with ${drawn}`);
        await caret(' now');
        await page.keyboard.type('Q');
        return `one ${link} nowQ`;
      });
      expect(again === `<p>one <a href="${to}">mercury</a> nowQ</p>`, `the page has ${again}`);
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

const LINK = '(https://x.example/a)';
const NEXT = [
  ['{lg|summer} **holidays**', 'summer', '{lg|summer}\n\n**xholidays**', '{lg|summerx} **holidays**'],
  ['**summer** *holidays* today', 'summer', '**summer**\n\n*xholidays* today', '**summerx** *holidays* today'],
  ['we had **fun** there', 'fun', 'we had **fun**\n\nxthere', 'we had **funx** there'],
  [`[my shop]${LINK} {xl|open}`, 'shop', `[my shop]${LINK}\n\n{xl|xopen}`, `[my shop]${LINK}x {xl|open}`],
  ['- **one** *two*\n- three', 'one', '- **one**\n- *xtwo*\n- three', '- **onex** *two*\n- three']
];
for (const phone of [false, true])
  for (const [md, word, split, joined] of phone ? NEXT.slice(0, 2) : NEXT)
    for (const [keys, want] of [
      [['Enter', 'Enter', 'Backspace'], split],
      [['Enter', 'Enter', 'Backspace', 'Backspace'], joined],
      [['Enter', 'Backspace', 'ControlOrMeta+z', 'ControlOrMeta+Shift+z'], joined]
    ])
      CASES.push([
        `${phone ? 'phone' : 'desktop'}: ${keys.join(', ').toLowerCase()} and a letter in ${JSON.stringify(md)}`,
        async (browser, user) => {
          await edit(browser, user, phone, md, async ({ page, caret }) => {
            await caret(word);
            for (const key of keys) await page.keyboard.press(key);
            await page.keyboard.type('x');
            return want;
          });
        }
      ]);

for (const back of [true, false])
  CASES.push([
    `enter at the end, ${back ? 'backspace' : 'delete'} and undo leave the lines whole`,
    async (browser, user) => {
      await edit(browser, user, false, '**one two**\n\nsix', async ({ page, caret }) => {
        await caret('two');
        for (const key of ['Enter', back ? 'Backspace' : 'Delete', 'ControlOrMeta+z']) await page.keyboard.press(key);
        expect(await page.evaluate(() => getSelection().isCollapsed), 'words are picked');
        return '**one two**\n\nsix';
      });
    }
  ]);
CASES.push([
  'a join takes no space from other lines with the same words',
  async (browser, user) => {
    await edit(browser, user, false, '**one** *two*\n\n**one**\n\n*two*', async ({ page, caret }) => {
      await caret('one');
      await page.keyboard.press('Enter');
      await page.locator(`${INK} > :last-child`).evaluate((line) => getSelection().collapse(line.querySelector('em').firstChild, 0));
      await page.keyboard.press('Backspace');
      return '**one**\n\n*two*\n\n**one***two*';
    });
  }
]);

const AGAIN = [
  [false, 'alpha words\n\nbeta words\n\ngamma words', 3, 'Backspace', 8],
  [false, 'alpha words\n\nbeta words\n\ngamma words', 1, 'Delete', 20],
  [true, '- alpha\n- {lg|beta}\n- gamma', 1, 'Backspace', 20]
];
for (const [phone, md, enters, key, rounds] of ENGINE === 'chromium' ? AGAIN : [])
  CASES.push([
    `${phone ? 'phone' : 'desktop'}: enter and ${key.toLowerCase()}, ${enters} each, ${rounds} times at the start of the second line of ${JSON.stringify(md)}`,
    async (browser, user) => {
      await edit(browser, user, phone, md, async ({ page, caret, seen }) => {
        await caret('beta', 0);
        for (let round = 1; round <= rounds; round += 1) {
          for (let n = 0; n < enters; n += 1) await page.keyboard.press('Enter');
          if (key === 'Delete') await page.keyboard.press('ArrowUp');
          for (let n = 0; n < enters; n += 1) await page.keyboard.press(key);
          const now = await page.locator(INK).innerText();
          expect(now === seen, `round ${round} leaves ${JSON.stringify(now)}`);
        }
        await page.keyboard.type('x');
        return md.replace('beta', 'xbeta');
      });
    }
  ]);

const SAME = [(w) => `{lg|${w}}`, (w) => `{lg|{lg|${w}}}`, (w) => `{2xl|{sm|{lg|${w}}}}`, (w) => `{lg|**${w}**}`, (w) => `{lg|[${w}]${LINK}}`];
const PAIRS = [...SAME.map((mark) => [mark, mark]), [(w) => `{lg|${w}}`, (w) => `{sm|${w}}`], [(w) => w, (w) => `{xl|**${w}**}`]];
const WORD_BACK = `${process.platform === 'darwin' ? 'Alt' : 'Control'}+Backspace`;
const JOINS = [
  ['a word deleted back over the break', (a, b) => `${a}\n\n${b}`, 0, WORD_BACK],
  ['a picked break deleted', (a, b) => `${a}\n\n${b}`, 7, 'Backspace'],
  ['a letter typed over a picked break', (a, b) => `${a}\n\n${b}`, 7, 'Q'],
  ['backspace after a list', (a, b) => `- ${a}\n\n${b}`, 0, 'Backspace'],
  ['delete before a list', (a, b) => `${a}\n\n- ${b}\n- three`, 0, 'Delete']
];
for (const [what, text, picked, key] of JOINS)
  for (const [a, b] of PAIRS) {
    const md = text(a('one two'), b('six ten'));
    CASES.push([
      `${what} in ${JSON.stringify(md)}`,
      async (browser, user) => {
        await edit(browser, user, false, md, async ({ page, caret }) => {
          if (picked) await caret('two', 1);
          else if (key === 'Delete') await caret('two');
          else await caret('six', 0);
          for (let i = 0; i < picked; i += 1) await page.keyboard.press('Shift+ArrowRight');
          await page.keyboard.press(key);
          const line = (await page.locator(`${INK} > :first-child`).innerText()).replace(/\u00a0/g, ' ').trim();
          const right = picked ? 'ten' : 'six ten';
          expect(line.startsWith('one ') && line.endsWith(right), `the line is ${JSON.stringify(line)}`);
          const left = `${line.slice(0, -right.length)}s`;
          await page.keyboard.type('s');
          const joined = a === b ? a(left + right) : a(left) + b(right);
          if (key === 'Delete') return `${joined}\n\n- three`;
          return text === JOINS[3][1] ? `- ${joined}` : joined;
        });
      }
    ]);
  }
const PICKED = '{lg|one two}\n\n{lg|six ten}';
const over = async ({ page, caret }, from, count, ...keys) => {
  await caret(from, 1);
  for (let i = 0; i < count; i += 1) await page.keyboard.press('Shift+ArrowRight');
  for (const key of keys) await page.keyboard.press(key);
};
const selected = (page) => page.evaluate(() => getSelection().toString().replace(/\s+/g, ' '));
for (const [what, md, act] of [
  [
    'one undo after a picked break is deleted or split picks it again',
    PICKED,
    async (box) => {
      for (const key of ['Backspace', 'Enter']) {
        await over(box, 'two', 7, key, 'ControlOrMeta+z');
        expect((await selected(box.page)) === 'wo six ', `after ${key} picked ${JSON.stringify(await selected(box.page))}`);
      }
      return PICKED;
    }
  ],
  [
    'a break picked by hand before a line of another kind and deleted',
    '- one\n\ntwo',
    async (box) => {
      await box.caret('one');
      const picked = () => box.page.evaluate(() => !getSelection().isCollapsed);
      for (const key of ['Shift+ArrowRight', 'Backspace']) await box.page.keyboard.press(key);
      expect(!(await picked()), 'the break is not deleted');
      await box.page.keyboard.press(UNDO);
      if (process.platform === 'darwin') expect(await picked(), 'the break is not picked again');
      return '- one\n\ntwo';
    }
  ],
  [
    'typing after a join is undone and redone goes in at the join',
    PICKED,
    async (box) => {
      await over(box, 'two', 7, 'Backspace', 'ControlOrMeta+z', 'ControlOrMeta+Shift+z', 's');
      return '{lg|one tsten}';
    }
  ],
  [
    'an undo of something later keeps its own selection',
    PICKED,
    async (box) => {
      await over(box, 'two', 7, 'Backspace', 'ControlOrMeta+z');
      await over(box, 'one', 2, 'ControlOrMeta+b', 'ControlOrMeta+z');
      expect((await selected(box.page)) === 'ne', `picked ${JSON.stringify(await selected(box.page))}`);
      return PICKED;
    }
  ],
  [
    'a letter typed over a whole link is no link',
    `one [two]${LINK}\n\n{lg|six ten}`,
    async (box) => {
      await box.caret('two', 0);
      for (let i = 0; i < 8; i += 1) await box.page.keyboard.press('Shift+ArrowRight');
      await box.page.keyboard.type('Qs');
      return 'one Qs{lg|ten}';
    }
  ]
])
  CASES.push([what, async (browser, user) => void (await edit(browser, user, false, md, act))]);

for (const phone of [false, true])
  for (const [mark, before = '', level = ''] of [
    [(w) => `{lg|${w}}`], [(w) => `**${w}**`], [(w) => `*${w}*`], [(w) => `~~${w}~~`], [(w) => `[${w}]${LINK}`], [(w) => `{lg|**${w}**}`], [(w) => `**{xl|*${w}*}**`],
    [(w) => `**${w}**`, 'My '], [(w) => `**${w}**`, 'My ', '# '], [(w) => `{lg|${w}}`, 'My ', '## ']
  ].slice(0, phone ? 3 : undefined)) {
    const md = `${level}${before}${mark('summer holidays')}`;
    CASES.push([
      `${phone ? 'phone' : 'desktop'}: shift and enter in ${JSON.stringify(md)}`,
      async (browser, user) => {
        const html = await edit(browser, user, phone, md, async ({ page, caret }) => {
          await caret('summer');
          await page.keyboard.press('Shift+Enter');
          const end = (await page.locator(`${INK} br`).count()) ? '\n' : '\n\n';
          return `${level}${before}${mark('summer')}${end}${level}${mark('holidays')}`;
        });
        expect(!/[*{}~[\]]/.test(html), `the page has ${html}`);
      }
    ]);
  }
for (const [md, last, whole] of [
  ['{lg|summer\nholidays}', 'holidays', '{lg|summer}\n{lg|holidaysQ}'],
  ['\\{lg|summer\nholidays}', 'holidays', '{lg|summer}\n{lg|holidaysQ}'],
  ['we had **summer\nholidays** there', ' there', 'we had **summer**\n**holidays** thereQ'],
  ['# My **summer\n# holidays**', 'holidays', '# My **summer**\n\n# **holidaysQ**'],
  [`[summer\nholidays]${LINK} now`, ' now', `[summer]${LINK}\n[holidays]${LINK} nowQ`]
])
  for (const typed of [true, false])
    CASES.push([
      `${JSON.stringify(md)} ${typed ? 'is whole after a letter' : 'opened and closed is not saved'}`,
      async (browser, user) => {
        await edit(browser, user, false, md, async ({ page, caret, seen }) => {
          expect(!/[*{}~[\]]/.test(seen), `the editor shows ${JSON.stringify(seen)}`);
          await caret(last);
          if (typed) await page.keyboard.type('Q');
          return typed ? whole : md;
        });
      }
    ]);

const MORE = '#about-set-format-size-more';
const LONG = `summer ${'holiday '.repeat(1248)}endings`;
const sizing = (what, md, want, act, phone = false) =>
  CASES.push([
    `${phone ? 'phone' : 'desktop'}: ${what} in ${JSON.stringify(md.slice(0, 40))}`,
    async (browser, user) => {
      await edit(browser, user, phone, md, async (box) => {
        await act({ ...box, press: (byKey) => (byKey ? box.page.keyboard.press('ControlOrMeta+Shift+Period') : box.page.locator(MORE).click()) });
        await box.page.keyboard.type('Q');
        return want;
      });
    }
  ]);
for (const phone of [false, true])
  for (const byKey of [false, true])
    for (const [md, want] of [
      ['summer holidays', '{lg|summerQ holidays}'],
      ['{lg|summer holidays}', '{xl|summerQ holidays}'],
      ['we **love summer** now', '{lg|we **love summerQ** now}'],
      ['one two\n\nthree summer four', '{lg|one two}\n\n{lg|three summerQ four}'],
      ['- one\n- summer two', '- {lg|one}\n- {lg|summerQ two}']
    ])
      sizing(
        `a letter after the text size ${byKey ? 'key' : 'button'} goes in at the caret`,
        md,
        want,
        async ({ caret, press }) => {
          await caret('summer');
          await press(byKey);
        },
        phone
      );
sizing('the caret at the start of a line stays there after the text size button', 'one\n\nsummer two', '{lg|one}\n\n{lg|Qsummer two}', async ({ caret, press }) => {
  await caret('summer', 0);
  await press();
});
sizing('enter, the text size button and backspace join the line again', 'summer holidays', '{lg|summerQ holidays}', async ({ page, caret, press }) => {
  await caret('summer');
  await page.keyboard.press('Enter');
  await press();
  await page.keyboard.press('Backspace');
});
for (const [md, want] of [['summer', '{lg|summer}\n\n{lg|Q}'], ['{lg|summer}', '{xl|summer}\n\n{xl|Q}']])
  sizing('an empty new line keeps the caret and takes the size', md, want, async ({ page, caret, press }) => {
    await caret('summer');
    await page.keyboard.press('Enter');
    await press();
  });
sizing('picked words stay picked after the text size button', 'one summer two', 'one {lg|Q} two', async ({ page, caret, press }) => {
  await caret('summer', 0);
  for (let i = 0; i < 6; i += 1) await page.keyboard.press('Shift+ArrowRight');
  await press();
  expect((await selected(page)) === 'summer', `picked ${JSON.stringify(await selected(page))}`);
});
sizing('a size that is over the limit leaves the caret', LONG, LONG.replace('summer', 'summerQ'), async ({ caret, press }) => {
  await caret('summer');
  await press();
});

const UNDO = 'ControlOrMeta+z';
const REDO = 'ControlOrMeta+Shift+z';
const TWO = '{lg|one}\n\n{lg|two}';
const LEFT = ['ArrowLeft', 'ArrowLeft', 'ArrowLeft'];
const APART = ENGINE === 'webkit' ? [UNDO, REDO] : [];
for (const [what, md, at, keys, want] of [
  ['backspace, undo and a letter keep both lines', TWO, ['two', 0], ['Backspace', UNDO], '{lg|one}\n\n{lg|xtwo}'],
  ['delete, undo and a letter keep both lines', TWO, ['one'], ['Delete', UNDO], '{lg|onex}\n\n{lg|two}'],
  ...[
    ['a list line and a plain line', '- one\n\ntwo', '- one\n\nxtwo', '- onex\n\ntwo'],
    ['a plain line and a quote', 'one\n\n> two', 'one\n\n> xtwo', 'onex\n\n> two'],
    ['two rows of one line', 'one\ntwo', 'one\nxtwo', 'onex\ntwo']
  ].flatMap(([lines, md, second, first]) => [
    [`backspace, undo and a letter keep ${lines} apart`, md, ['two', 0], ['Backspace', UNDO], second],
    [`backspace, undo, redo, undo and a letter keep ${lines} apart`, md, ['two', 0], ['Backspace', UNDO, REDO, UNDO], second],
    [`delete, undo and a letter keep ${lines} apart`, md, ['one'], ['Delete', UNDO], first]
  ]),
  ...(ENGINE === 'chromium'
    ? ['one\n\ntwo', '1. one\n\ntwo', '**one**\n\ntwo\n\nsix'].map((md) => ['a line emptied, taken back and undone gets the next letter', md, ['two'], [...LEFT.map(() => 'Shift+ArrowLeft'), 'Backspace', 'Backspace', UNDO], md.replace('two', 'x')])
    : []),
  ...(ENGINE === 'chromium' && process.platform === 'darwin'
    ? [
        ...['Backspace', 'Alt+Backspace', 'Meta+Backspace'].flatMap((key) =>
          ['one\n\n', '**one**\n\n', '- one\n\n'].map((line) => [`a link line emptied, taken back with ${key} and undone gets the next letter`, `${line}[two]${LINK}`, ['two'], [...LEFT.map(() => 'Shift+ArrowLeft'), 'Backspace', key, UNDO], `${line}x`])
        ),
        ...['Delete', 'Alt+Delete'].flatMap((key) =>
          ['two', '**two**', '> two'].map((line) => [`a link line emptied, taken back with ${key} and undone gets the next letter`, `[one]${LINK}\n\n${line}`, ['one'], [...LEFT.map(() => 'Shift+ArrowLeft'), 'Backspace', key, UNDO], `x\n\n${line}`])
        ),
        ['a link line emptied between two lines, taken back and undone gets the next letter', `one\n\n[two]${LINK}\n\nsix`, ['two'], [...LEFT.map(() => 'Shift+ArrowLeft'), 'Backspace', 'Backspace', UNDO], 'one\n\nx\n\nsix']
      ]
    : []),
  ['delete, undo, redo and a letter go in at the join', TWO, ['one'], ['Delete', UNDO, REDO], '{lg|onextwo}'],
  ['two joins, two undos and two redos keep every letter', `${TWO}\n\n{lg|six}`, ['six', 0], ['Backspace', ...APART, ...LEFT, 'Backspace', ...APART, UNDO, UNDO, REDO, REDO], '{lg|onextwosix}'],
  ['two enters, two backspaces, undo and redo', '{lg|one} **two**', ['one'], ['Enter', 'Enter', 'Backspace', 'Backspace', UNDO, REDO], '{lg|onex} **two**'],
  ['two enters, a letter and its backspace join with the space', '{lg|one} **two**', ['one'], ['Enter', 'Enter', 'Backspace', 'q', 'Backspace', 'Backspace'], '{lg|onex} **two**'],
  ['enter and delete keep the space', '{lg|one} **two**', ['one'], ['Enter', 'ArrowLeft', 'Delete'], '{lg|onex} **two**'],
  ['two enters and two deletes keep the space', '{lg|one} **two**', ['one'], ['Enter', 'Enter', 'ArrowLeft', 'ArrowLeft', 'Delete', 'Delete'], '{lg|onex} **two**'],
  ['shift enter before a word and backspace keep the space', 'we **summer** now', ['summer', 0], ['Shift+Enter', 'Backspace'], 'we x**summer** now'],
  ['shift enter before a word and backspace keep the space', 'we summer now', ['summer', 0], ['Shift+Enter', 'Backspace'], 'we xsummer now'],
  ['shift enter before a word and backspace keep the space', '{lg|summer} **holidays**', ['holidays', 0], ['Shift+Enter', 'Backspace'], '{lg|summer} x**holidays**'],
  ['shift enter before a word and backspace keep the space', '{lg|we **summer** now}', ['summer', 0], ['Shift+Enter', 'Backspace'], '{lg|we x**summer** now}'],
  ['shift enter before a word and delete keep the space', '- we {lg|summer} now', ['summer', 0], ['Shift+Enter', 'ArrowLeft', 'Delete'], '- we x{lg|summer} now'],
  ['shift enter before a word, the break picked and backspace keep the space', 'we **summer** now', ['summer', 0], ['Shift+Enter', 'Shift+ArrowLeft', 'Backspace'], 'we x**summer** now'],
  ['shift enter before a word, backspace, undo and redo keep the space', 'we **summer** now', ['summer', 0], ['Shift+Enter', 'Backspace', UNDO, REDO], 'we x**summer** now'],
  ['shift enter after a word and backspace keep the space', `{lg|we [summer]${LINK} now}`, ['summer'], ['Shift+Enter', 'Backspace'], `{lg|we [summer]${LINK}x now}`],
  ['shift enter after a word and backspace keep the space', 'we **summer** now', ['summer'], ['Shift+Enter', 'Backspace'], 'we **summerx** now'],
  ['shift enter after a word, backspace, undo and redo keep the space', `we [summer]${LINK} now`, ['summer'], ['Shift+Enter', 'Backspace', UNDO, REDO], `we [summer]${LINK}x now`],
  ['enter, shift enter and two backspaces keep the space', 'we **love** **summer** days', ['love'], ['Enter', 'Shift+Enter', 'Backspace', 'Backspace'], 'we **lovex** **summer** days'],
  ['enter, shift enter and two backspaces keep the space', '- we **love** *summer* days', ['love'], ['Enter', 'Shift+Enter', 'Backspace', 'Backspace'], '- we **lovex** *summer* days'],
  ['enter, shift enter and two backspaces keep the space', '{lg|love} {lg|summer}', ['love'], ['Enter', 'Shift+Enter', 'Backspace', 'Backspace'], '{lg|lovex} {lg|summer}'],
  ...(process.platform === 'darwin'
    ? [
        ['shift enter before a word, cmd and backspace keep the space', 'we love summer days', ['summer', 0], ['Shift+Enter', 'Meta+Backspace'], 'we love xsummer days'],
        ['shift enter before a word, cmd and backspace keep the space', '- we love **summer** days', ['summer', 0], ['Shift+Enter', 'Meta+Backspace'], '- we love x**summer** days'],
        ['shift enter before a word, cmd and backspace, undo and redo keep the space', 'we **love** *summer*', ['summer', 0], ['Shift+Enter', 'Meta+Backspace', UNDO, REDO], 'we **love** x*summer*'],
        ['enter after a word, cmd and backspace keep the space', 'we **love** summer days', ['love'], ['Enter', 'Meta+Backspace'], 'we **lovex** summer days'],
        ['enter after a word, cmd and backspace keep the space', `we [love]${LINK} summer days`, ['love'], ['Enter', 'Meta+Backspace'], `we [love]${LINK}x summer days`],
        ['enter after a word, cmd and backspace keep the space', '# we love summer days', ['love'], ['Enter', 'Meta+Backspace'], '**we lovex summer days**']
      ]
    : []),
  ...(ENGINE === 'webkit' && process.platform === 'darwin'
    ? []
    : [
        ['shift enter after a word and a letter keep the space', 'we **summer** now', ['summer'], ['Shift+Enter'], 'we **summer**\nx now'],
        ['shift enter after a word and a letter keep the space', `{lg|we [summer]${LINK} now}`, ['summer'], ['Shift+Enter'], `{lg|we [summer]${LINK}}\n{lg|x now}`],
        ['shift enter after a word, undo, redo and a letter keep the space', 'we **summer** now', ['summer'], ['Shift+Enter', UNDO, REDO], 'we **summer**\nx now'],
        ['shift enter after a word, undo, redo and a letter keep the space', `we [summer]${LINK} now`, ['summer'], ['Shift+Enter', UNDO, REDO], `we [summer]${LINK}\nx now`],
        ['shift enter after a word, undo and redo twice and a letter keep the space', '> we **summer** now', ['summer'], ['Shift+Enter', UNDO, REDO, UNDO, REDO], '> we **summer**\n> x now'],
        ['shift enter between two marked words and a letter keep the space', 'we **summer** **now**', ['summer'], ['Shift+Enter'], 'we **summer**\nx **now**'],
        ['shift enter between two marked words and a letter keep the space', `- we [summer]${LINK} *now*`, ['summer'], ['Shift+Enter'], `- we [summer]${LINK} x *now*`],
        ...(ENGINE === 'webkit' ? [['shift enter between two bold words, undo, redo and a letter keep the space', 'we **summer** **now**', ['summer'], ['Shift+Enter', UNDO, REDO], 'we **summer**\nx **now**']] : [])
      ]),
  ...(ENGINE === 'chromium' && process.platform === 'darwin'
    ? [
        ['a line of a link split by enter, taken back a word and broken again shows no address', `[one two]${LINK}`, ['two', 0], ['Shift+Enter', 'Enter', WORD_BACK, 'Shift+Enter'], `[one]${LINK}\n[x]${LINK}[two]${LINK}`],
        ['a line of another link joined to an empty row of a link keeps both addresses', `[one two]${LINK}\n\n[six](https://x.example/b)`, ['two', 0], ['Shift+Enter', 'Delete', 'Delete', 'Delete', 'Alt+Delete'], `[one]${LINK}\n[x]${LINK}[six](https://x.example/b)`]
      ]
    : []),
  ['backspace inside the second line takes one letter', '{lg|one}\n\n**two**', ['two', 1], ['Backspace'], '{lg|one}\n\n**xwo**'],
  ['delete inside the first line takes one letter', '{lg|one}\n\n**two**', ['one', 2], ['Delete'], '{lg|onx}\n\n**two**'],
  ['backspace on a quote after a line', '**one**\n\n> two', ['two', 0], ['Backspace'], '**onex**two'],
  ['backspace after a quote', '> one\n\n**two**', ['two', 0], ['Backspace'], '> onex**two**'],
  ['delete on the empty line before a quote keeps the quote', 'one\n\n> two', ['one'], ['Enter', 'Delete'], 'one\n\n> xtwo'],
  ['backspace on the empty line after a line', '**one**\n\n*two*', ['one'], ['Enter', 'Backspace'], '**onex**\n\n*two*'],
  ['backspace on the empty line after a link', `[one]${LINK}`, ['one'], ['Enter', 'Backspace'], `[one]${LINK}x`]
])
  CASES.push([
    `${what} in ${JSON.stringify(md)}`,
    async (browser, user) => {
      await edit(browser, user, false, md, async ({ page, caret }) => {
        await caret(...at);
        for (const key of keys) await page.keyboard.press(key);
        await page.keyboard.type('x');
        return want;
      });
    }
  ]);

if (ENGINE === 'chromium')
  for (const [md, tag, keys, want] of [
    ['> green', 'blockquote', ['q', 'Enter', 'Backspace'], '> qxgreen'],
    ['- tea\n- green', 'li', ['q', 'Enter', 'Backspace'], '- tea\n- qxgreen'],
    ['tea\n\ngreen', 'p', ['q', 'Enter', 'Backspace'], 'tea\n\nqxgreen'],
    ['tea\n\n**green**', 'p', ['q', 'Enter', 'ArrowLeft', 'Delete'], 'tea\n\n**qxgreen**'],
    ['> green', 'blockquote', ['Shift+Enter', 'q', 'Enter', 'Backspace'], '> qxgreen'],
    ['> green', 'blockquote', ['q', 'Enter', 'Backspace', UNDO, REDO], '> qxgreen'],
    ['> green', 'blockquote', ['Enter', 'Backspace'], '> xgreen'],
    ['> green', 'blockquote', ['Shift+Enter', 'Enter', 'Backspace'], '> xgreen'],
    ['> green', 'blockquote', ['Space', 'Enter', 'Backspace'], '> xgreen'],
    ['- tea\n- green', 'li', ['Shift+Enter', 'Enter', 'Backspace'], '- tea\n- xgreen'],
    ['- tea\n- green', 'li', ['Space', 'Enter', 'Backspace'], '- tea\n- xgreen'],
    ['> green', 'blockquote', ['Shift+Enter', 'Enter', 'Backspace', UNDO, REDO], '> xgreen'],
    ['> green', 'blockquote', ['Space', 'Enter', 'Backspace', UNDO, REDO], '> xgreen']
  ])
    CASES.push([
      `shift enter, ${keys.join(', ')} at the start of green leave one line in ${JSON.stringify(md)}`,
      async (browser, user) => {
        await edit(browser, user, false, md, async ({ page, caret }) => {
          await caret('green', 0);
          const steps = [];
          for (const key of ['Shift+Enter', ...keys]) {
            await page.keyboard.press(key);
            steps.push(await page.locator(INK).innerHTML());
            if (key === UNDO || key === REDO) expect(steps.at(-1) === steps.at(-3), `${key} leaves ${steps.at(-1)}, not ${steps.at(-3)}`);
          }
          const last = await page.locator(INK).evaluate((el, line) => [...el.querySelectorAll(line)].at(-1).textContent, tag);
          expect(last.endsWith('green'), `the last line holds ${JSON.stringify(last)}`);
          await page.keyboard.type('x');
          return want;
        });
      }
    ]);

if (ENGINE === 'chromium')
  for (const [md, looks, want, keys = ['Shift+Enter', 'Enter']] of [
    ['*day* **green**', 'strong', '*day*\n\n**green**'],
    ['*day* **green**', 'b,strong', '*day*\n\n**green**', ['Shift+Enter', 'Shift+Enter', 'Enter']],
    ['**day** *green*', 'em', '**day**\n\n*green*'],
    ['*day* ~~green~~', 's,del,strike', '*day*\n\n~~green~~'],
    ['*day* ***green***', 'strong em,em strong', '*day*\n\n***green***'],
    ['*day* {lg|**green**}', '[data-size] strong,strong [data-size]', '*day*\n\n{lg|**green**}'],
    ['*day* **[green](https://x.example/a)**', 'strong a,a strong', '*day*\n\n**[green](https://x.example/a)**'],
    ['*day* **[green](https://x.example/a)**', 'a[style*="bold"],b a,a b,strong a,a strong', '*day*\n\n**[green](https://x.example/a)**', ['Shift+Enter', 'Shift+Enter', 'Enter']],
    ['*day* ***green***', 'i[style*="bold"],b i,i b,strong em,em strong', '*day*\n\n***green***', ['Shift+Enter', 'Shift+Enter', 'Enter']],
    ['{lg|day} **green**', 'strong', '{lg|day}\n\n**green**'],
    ['- *day* **green**', 'li strong', '- *day*\n- **green**'],
    ['> *day* **green**', 'blockquote strong', '> *day*\n\n> **green**'],
    ['# **day** *green*', 'em', '# **day**\n\n# *green*']
  ])
    CASES.push([
      `backspace, ${keys.join(', ')} before green keep its look in ${JSON.stringify(md)}`,
      async (browser, user) => {
        await edit(browser, user, false, md, async ({ page, caret }) => {
          const lines = async () => page.locator(INK).evaluate((el, look) => [el.innerText.trimEnd(), [...el.querySelectorAll(look)].some((mark) => mark.textContent.trim() === 'green')], looks);
          await caret('green', 0);
          const steps = [];
          for (const key of ['Backspace', ...keys]) {
            await page.keyboard.press(key);
            steps.push(await lines());
            expect(steps.at(-1)[1], `green lost its look after ${key}`);
          }
          await page.keyboard.press(UNDO);
          expect(JSON.stringify(await lines()) === JSON.stringify(steps.at(-2)), `undo shows ${JSON.stringify(await lines())}`);
          await page.keyboard.press(REDO);
          expect(JSON.stringify(await lines()) === JSON.stringify(steps.at(-1)), `redo shows ${JSON.stringify(await lines())}`);
          return want;
        });
      }
    ]);

if (ENGINE === 'chromium')
  for (const [md, what, make, back] of [
    ['summer days\n\n{lg|winter nights}\n\nspring rain\n\nthe end', 'one letter at the end', ({ page, caret }) => caret('the end').then(() => page.keyboard.type('k')), 2],
    ['summer days\n\n{lg|winter nights}\n\nspring rain\n\nthe end', 'one letter over spring', ({ page, caret }) => caret('spring', 0).then(() => pressAll(page, ['Shift+Alt+ArrowRight', 'k'])), 2],
    ['{lg|summer days}\n\n{lg|winter nights}\n\nspring rain\n\nthe end', 'one letter at the end', ({ page, caret }) => caret('the end').then(() => page.keyboard.type('k')), 2],
    ['summer days\n\n{lg|winter nights}\n\nthe end', 'one letter there', ({ page }) => page.keyboard.type('k'), 1],
    ['summer days\n\n{lg|winter nights}\n\nthe end', 'a word there', ({ page }) => page.keyboard.type('kite'), 4]
  ])
    CASES.push([
      `undo after enter over a break and ${what} keeps two lines in ${JSON.stringify(md)}`,
      async (browser, user) => {
        await edit(browser, user, false, md, async ({ page, caret }) => {
          const lines = () => page.locator(INK).evaluate((el) => [...el.children].map((line) => line.textContent).join('|'));
          const was = await lines();
          await caret('days');
          await pressAll(page, ['Shift+ArrowRight', 'Enter']);
          expect((await lines()) === was, `enter shows ${await lines()}`);
          await make({ page, caret });
          const typed = await lines();
          for (let i = 0; i < back; i += 1) {
            await page.keyboard.press(UNDO);
            await page.waitForTimeout(100);
            expect(!(await lines()).includes('dayswinter'), `undo ${i + 1} shows ${await lines()}`);
          }
          expect((await lines()) === was, `${back} undos show ${await lines()}`);
          for (let i = 0; i < back; i += 1) {
            await page.keyboard.press(REDO);
            await page.waitForTimeout(100);
          }
          expect((await lines()) === typed, `redo shows ${await lines()}`);
          await pressAll(page, Array(back).fill(UNDO));
          return md;
        });
      }
    ]);

if (ENGINE === 'chromium')
  for (const [second, key, left] of [
    ['summer days', 'Backspace', '{lg|wet road}ummer days'],
    ['summer days', 'Enter', '{lg|wet road}\n\nummer days'],
    ['**summer** days', 'Backspace', '{lg|wet road}**ummer** days']
  ])
    for (const [where, back] of [
      ['at the end', 2],
      ['there', 1]
    ])
      CASES.push([
        `undo after ${key} over two lines, enter over a break and one letter ${where} keeps two lines before ${second}`,
        async (browser, user) => {
          await edit(browser, user, false, `house\n\n{lg|wet roads}\n\n${second}\n\nthe end`, async ({ page, caret }) => {
            const lines = () => page.locator(INK).evaluate((el) => [...el.children].map((line) => line.textContent).join('|'));
            await caret('wet road');
            await pressAll(page, ['Shift+ArrowRight', 'Shift+ArrowRight', 'Shift+ArrowRight', key]);
            const was = await lines();
            await caret('house');
            await pressAll(page, ['Shift+ArrowRight', 'Enter']);
            if (back === 2) await caret('the end');
            await page.keyboard.type('k');
            for (let i = 0; i < back; i += 1) {
              await page.keyboard.press(UNDO);
              await page.waitForTimeout(100);
              expect((await lines()) === was, `undo ${i + 1} shows ${await lines()}`);
            }
            return `house\n\n${left}\n\nthe end`;
          });
        }
      ]);

const LOOKED = [
  ['summer sale at [**our shop**](https://x.example/a) now', 'a strong'],
  ['summer sale at [*our shop*](https://x.example/a) now', 'a em'],
  ['summer sale at [~~our shop~~](https://x.example/a) now', 'a s'],
  ['summer sale at [***our shop***](https://x.example/a) now', 'a strong em,a em strong'],
  ['summer sale at [{lg|**our shop**}](https://x.example/a) now', 'a [data-size] strong'],
  ['summer sale at {lg|[**our shop**](https://x.example/a)} now', '[data-size] a strong'],
  ['summer sale at [**our** shop](https://x.example/a) now', 'a strong'],
  ['summer sale at **[*our shop*](https://x.example/a)** now', 'strong a em,a strong em,a em strong'],
  ['**summer** sale at [*our shop*](https://x.example/a) now', 'a em'],
  ['- summer sale at [**our shop**](https://x.example/a) now', 'li a strong', '\n- '],
  ['> summer sale at [**our shop**](https://x.example/a) now', 'blockquote a strong', '\n\n> '],
  ['# summer sale at [*our shop*](https://x.example/a) now', 'a em', '\n\n# ']
];
for (const phone of ENGINE === 'chromium' ? [false, true] : [])
  for (const [md, look, next = '\n\n'] of LOOKED)
    for (const keys of phone ? [['Shift+Enter', 'Enter']] : [['Shift+Enter', 'Enter'], ['Shift+Enter', 'Shift+Enter', 'Enter']])
      CASES.push([
        `${phone ? 'phone' : 'desktop'}: ${keys.join(', ')} before the link keep the look in it in ${JSON.stringify(md)}`,
        async (browser, user) => {
          const [first, rest] = md.split(/ (?=(?:\*\*|\{lg\|)?\[)/);
          const page = await edit(browser, user, phone, md, async ({ page, caret }) => {
            const now = () => page.locator(INK).evaluate((el, what) => [el.innerText.trimEnd(), [...el.querySelectorAll(what)].some((mark) => /^our( shop)?$/.test(mark.textContent)), el.querySelectorAll('a[href]').length], look);
            await caret('our', 0);
            const steps = [await now()];
            for (const key of keys) {
              await page.keyboard.press(key);
              steps.push(await now());
              expect(steps.at(-1)[1], `the look is gone after ${key}`);
              expect(steps.at(-1)[2] === 1, `${steps.at(-1)[2]} links after ${key}`);
            }
            for (const [key, at] of [[UNDO, -2], [REDO, -1]]) {
              await page.keyboard.press(key);
              expect(JSON.stringify(await now()) === JSON.stringify(steps.at(at)), `${key} shows ${JSON.stringify(await now())}`);
            }
            return `${first}${next}${rest}`;
          });
          expect(/<a [^>]*>(?:<[^>]*>)*<(?:strong|em|s)>|<(?:strong|em|s)>(?:<[^>]*>)*<a /.test(page), `the page has ${page}`);
        }
      ]);

if (ENGINE === 'chromium')
  CASES.push([
    'a link made bold by hand keeps it after shift and enter and enter before it',
    async (browser, user) => {
      const page = await edit(browser, user, false, 'summer sale at [our shop](https://x.example/a) now', async ({ page, caret }) => {
        await caret('our', 0);
        for (let i = 0; i < 8; i += 1) await page.keyboard.press('Shift+ArrowRight');
        await page.keyboard.press('ControlOrMeta+b');
        await page.keyboard.press('ArrowLeft');
        await page.keyboard.press('Shift+Enter');
        await page.keyboard.press('Enter');
        return 'summer sale at\n\n[**our shop**](https://x.example/a) now';
      });
      expect(page.includes('<strong>our shop</strong></a>'), `the page has ${page}`);
    }
  ]);

for (const [md, want] of [
  ['summer sale at [**our shop**](https://x.example/a) now', /^summer sale at\s+(\*\*)?\[(\*\*)?our shop(\*\*)?\]\(https:\/\/x\.example\/a\)(\*\*)? now$/],
  ['- summer sale at [*our shop*](https://x.example/a) now', /^- summer sale at\s+(- )?\*?\[\*?our shop\*?\]\(https:\/\/x\.example\/a\)\*? now$/]
])
  CASES.push([
    `shift enter, enter, backspace before the link keep its address in ${JSON.stringify(md)}`,
    async (browser, user) => {
      const page = await edit(browser, user, false, md, async ({ page, caret }) => {
        const saved = page.waitForResponse((res) => res.request().method() === 'PUT' && want.test(res.request().postDataJSON()?.blocks?.[0]?.md ?? ''));
        await caret('our', 0);
        await pressAll(page, ['Shift+Enter', 'Enter', 'Backspace']);
        return (await saved).request().postDataJSON().blocks[0].md;
      });
      expect(/<a href="https:\/\/x\.example\/a"/.test(page) && /<(strong|em)>/.test(page), `the page has ${page}`);
    }
  ]);

const LETTERS = [
  ['we **love** summer days', 'we **lovex** summer days'],
  ['we *love* summer days', 'we *lovex* summer days'],
  ['we ~~love~~ summer days', 'we ~~lovex~~ summer days'],
  [`we [love]${LINK} summer days`, `we [love]${LINK}x summer days`],
  ['we {lg|love} summer days', 'we {lg|lovex} summer days'],
  ['we **love** **summer** days', 'we **lovex** **summer** days'],
  [`we [love]${LINK} **summer** days`, `we [love]${LINK}x **summer** days`],
  ['- we **love** summer days\n- tea', '- we **lovex** summer days\n- tea'],
  ['we love summer days', 'we lovex summer days']
];
for (const phone of [false, true])
  for (const [md, want] of phone ? [LETTERS[0], LETTERS[3], LETTERS[5]] : LETTERS)
    for (const keys of [
      ['k', 'Backspace', 'Backspace'],
      ['k', 'i', 'Backspace', 'Backspace', 'Backspace'],
      ...(process.platform === 'darwin' ? [['k', 'i', 'Meta+Backspace', 'Meta+Backspace']] : []),
      ['k', 'Backspace', 'Backspace', ...Array(4).fill(UNDO), ...Array(4).fill(REDO)]
    ])
      CASES.push([
        `${phone ? 'phone' : 'desktop'}: enter, ${keys.join(', ')} keep the space in ${JSON.stringify(md)}`,
        async (browser, user) => {
          const page = await edit(browser, user, phone, md, async ({ page, caret, seen }) => {
            await caret('love');
            await pressAll(page, ['Enter', ...keys]);
            const now = await page.locator(INK).innerText();
            expect(now.trimEnd() === seen.trimEnd(), `the box shows ${JSON.stringify(now)}`);
            await page.keyboard.type('x');
            return want;
          });
          expect(page.replace(/<[^>]*>/g, '').startsWith('we lovex summer days'), `the page has ${page}`);
        }
      ]);
for (const key of ['Backspace', 'Delete'])
  CASES.push([
    `enter, a letter and ${key.toLowerCase()} over the break keep the space behind the letter`,
    async (browser, user) => {
      await edit(browser, user, false, 'we **love** summer days', async ({ page, caret }) => {
        await caret('love');
        await pressAll(page, ['Enter', 'k']);
        await caret(...(key === 'Delete' ? ['love'] : ['k', 0]));
        const rows = await page.locator(INK).innerText();
        await pressAll(page, [key, UNDO]);
        if (ENGINE === 'chromium') expect((await page.locator(INK).innerText()) === rows, 'undo does not bring the break back');
        await page.keyboard.press(REDO);
        return 'we **love**k summer days';
      });
    }
  ]);
const ANEW = [
  ['we **love** summer days', (x) => `we **love${x}** Summer days`],
  [`we [love]${LINK} summer days`, (x) => `we [love]${LINK}${x} Summer days`],
  ['- we {lg|love} summer days\n- tea', (x) => `- we {lg|love${x}} Summer days\n- tea`],
  ['we **love** *summer* days', (x) => `we **love${x}** *Summer* days`]
];
for (const phone of [false, true])
  for (const [md, want] of phone ? [ANEW[0]] : ANEW)
    for (const keys of [
      ['Backspace'],
      ['ArrowLeft', 'Delete'],
      ['Shift+ArrowLeft', 'Backspace'],
      ['Shift+ArrowLeft', 'x'],
      ...(process.platform === 'darwin' ? [['Meta+Backspace']] : []),
      ...(process.platform === 'darwin' && ENGINE === 'chromium' ? [['Alt+Backspace']] : [])
    ])
      CASES.push([
        `${phone ? 'phone' : 'desktop'}: enter, the first letter typed anew and ${keys.join(', ')} keep the next word whole in ${JSON.stringify(md)}`,
        async (browser, user) => {
          const typed = keys.includes('x') ? 'x' : '';
          const page = await edit(browser, user, phone, md, async ({ page, caret }) => {
            await caret('love');
            await pressAll(page, ['Enter', 'Delete', 'S', 'ArrowLeft', ...keys]);
            const now = await page.locator(INK).innerText();
            expect(now.replace(/\u00a0/g, ' ').startsWith(`we love${typed} Summer days`), `the box shows ${JSON.stringify(now)}`);
            return want(typed);
          });
          expect(page.replace(/<[^>]*>/g, '').startsWith(`we love${typed} Summer days`), `the page has ${page}`);
        }
      ]);
if (ENGINE === 'chromium')
  for (const [what, md, keys, want] of [
    ['enter, delete, undo and backspace over the break keep the next word whole', 'we **love** summer days', ['Enter', 'Delete', UNDO, ['summer', 0], 'Shift+ArrowLeft', 'Backspace'], 'we **love** summer days'],
    ['two lines with the same words get no space after an undo', 'we **love** summer\n\nwe love\n\nsummer', ['Enter', 'Backspace', 'k', UNDO, ['we love'], 'Delete'], 'we **love** summer\n\nwe lovesummer'],
    ['a deleted space does not come back after enter and an undo', 'we **love** summer days', ['Enter', 'Backspace', 'Delete', 'Enter', 'k', UNDO, 'Backspace'], 'we **love**summer days']
  ])
    CASES.push([
      what,
      async (browser, user) => {
        await edit(browser, user, false, md, async ({ page, caret }) => {
          await caret('love');
          for (const key of keys) await (Array.isArray(key) ? caret(...key) : page.keyboard.press(key));
          return want;
        });
      }
    ]);
const putIn = (page, how, text) =>
  page.evaluate(
    ([where, way, words]) => {
      const el = document.querySelector(where);
      const init = { bubbles: true, cancelable: true };
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', words);
      el.dispatchEvent(way === 'paste' ? new ClipboardEvent('paste', { ...init, clipboardData }) : new InputEvent('beforeinput', { ...init, inputType: 'insertFromDrop', data: words }));
    },
    [INK, how, text]
  );
const PUT = 'warm\nwet\nend';
const NEAR_FULL = `${'word '.repeat(2000).slice(0, 10000 - 14 - ANEW[0][0].length - 4)}x\n\n`;
for (const phone of [false, true])
  for (const how of ['paste', 'drop'])
    for (const [md, joined] of how === 'drop' ? [[`${NEAR_FULL}${ANEW[0][0]}`, (x) => `${NEAR_FULL}${ANEW[0][1](x)}`]] : phone ? [ANEW[0]] : ANEW)
      for (const history of ENGINE === 'chromium' ? [[], [UNDO], [UNDO, REDO]] : [[], [UNDO, REDO]])
        CASES.push([
          `${phone ? 'phone' : 'desktop'}: enter, a ${how} of three lines behind it${history.map((key) => (key === UNDO ? ', undo' : ', redo')).join('')} and a break taken back keep the space in ${JSON.stringify(md.replace(NEAR_FULL, ''))}`,
          async (browser, user) => {
            await edit(browser, user, phone, md, async ({ page, caret }) => {
              await caret('love');
              await page.keyboard.press('Enter');
              await caret('days');
              await putIn(page, how, how === 'drop' ? `${PUT} and more` : PUT);
              await pressAll(page, history);
              await caret('love');
              await pressAll(page, ['Shift+ArrowRight', 'Backspace', 'x']);
              const line = md.startsWith('- ') ? '\n- ' : '\n\n';
              const put = history.length === 1 ? '' : PUT.replaceAll('\n', line);
              return joined('x').replace(/[Ss]ummer(\*?) days/, `summer$1 days${put}`);
            });
          }
        ]);
const PICKED_LINKS = [
  [`see\n[**our shop**]${LINK} now`, 'a strong', `see\n\n[**r shop**]${LINK} now`],
  [`see\n[*our shop*]${LINK} now`, 'a em', `see\n\n[*r shop*]${LINK} now`],
  [`see\n[~~our shop~~]${LINK} now`, 'a s', `see\n\n[~~r shop~~]${LINK} now`],
  [`see\n[{lg|**our shop**}]${LINK} now`, 'a [data-size] strong', `see\n\n[{lg|**r shop**}]${LINK} now`],
  [`> see\n> [**our shop**]${LINK} now`, 'blockquote a strong', `> see\n\n> [**r shop**]${LINK} now`],
  [`see [**our shop**]${LINK} now`, 'a strong', `see\n\n[**r shop**]${LINK} now`, ['Shift+Enter']],
  [`- see [*our shop*]${LINK} now`, 'a em', `- see\n- [*r shop*]${LINK} now`, ['Shift+Enter']]
];
for (const phone of ENGINE === 'chromium' ? [false, true] : [])
  for (const [md, look, want, before = []] of PICKED_LINKS)
    CASES.push([
      `${phone ? 'phone' : 'desktop'}: ${[...before, 'enter'].join(', ')} over the first letters of the link keep the look in it in ${JSON.stringify(md)}`,
      async (browser, user) => {
        const page = await edit(browser, user, phone, md, async ({ page, caret }) => {
          const now = () => page.locator(INK).evaluate((el, what) => [el.innerText.trimEnd(), [...el.querySelectorAll(what)].map((mark) => mark.textContent).filter(Boolean).join(), el.querySelectorAll('a[href]').length], look);
          await caret('our', 0);
          await pressAll(page, [...before, 'Shift+ArrowRight', 'Shift+ArrowRight']);
          const was = await now();
          await page.keyboard.press('Enter');
          const [, words, links] = await now();
          expect(words === 'r shop' && links === 1, `the link shows ${JSON.stringify(await now())}`);
          const split = await now();
          for (const [key, state] of [[UNDO, was], [REDO, split]]) {
            await page.keyboard.press(key);
            expect(JSON.stringify(await now()) === JSON.stringify(state), `${key} shows ${JSON.stringify(await now())}`);
          }
          return want;
        });
        expect(/<a [^>]*>(?:<[^>]*>)*<(?:strong|em|s)>r shop/.test(page), `the page has ${page}`);
      }
    ]);
for (const [what, md, keys, want] of [
  ['a letter over the first letters of the link', `see\n[**our shop**]${LINK} now`, ['k'], `see\n[**kr shop**]${LINK} now`],
  ['backspace over the first letters of the link and enter', `see\n[**our shop**]${LINK} now`, ['Backspace', 'Enter'], `see\n\n[**r shop**]${LINK} now`],
  ['enter over the first letters of a bold word', 'see\n**our shop** now', ['Enter'], 'see\n\n**r shop** now'],
  ['enter over the first letters of a link in bold', `see\n**[our shop]${LINK}** now`, ['Enter'], `see\n\n**[r shop]${LINK}** now`],
  ['enter over the first letters of a link with no break before it', `see [**our shop**]${LINK} now`, ['Enter'], `see\n\n[**r shop**]${LINK} now`]
])
  if (ENGINE === 'chromium')
    CASES.push([
      `${what} keeps the look in ${JSON.stringify(md)}`,
      async (browser, user) => {
        await edit(browser, user, false, md, async ({ page, caret }) => {
          await caret('our', 0);
          await pressAll(page, ['Shift+ArrowRight', 'Shift+ArrowRight', ...keys]);
          return want;
        });
      }
    ]);

const BREAKS = [
  ['one two\n\n**six ten**', 'one two\n\n**xsix ten**'],
  ['one two\n\n*six ten*', 'one two\n\n*xsix ten*'],
  ['one two\n\n~~six ten~~', 'one two\n\n~~xsix ten~~'],
  ['one two\n\n## *six* ten', 'one two\n\n## *xsix* ten'],
  ['**one two**\n*six ten*\nsun', '**one two**\n\n*xsix ten*\nsun'],
  ['**one two**\n\n*six* ten', '**one two**\n\n*xsix* ten'],
  ['**one two**\n\n**six ten**', '**one two**\n\n**xsix ten**'],
  ['- one two\n- **six ten**\n- sun', '- one two\n- **xsix ten**\n- sun'],
  ['- one two\n\n**six ten**', '- one two\n- **xsix ten**'],
  ['> one two\n\n**six ten**', '> one two\n\n> **xsix ten**'],
  ['> one two\n> **six ten**\n> sun', '> one two\n\n> **xsix ten**\n> sun'],
  ['> one two\n\n- **six ten**\n- sun', '> one two\n\n> **xsix ten**\n\n- sun'],
  ['> one two\n\n**six ten**\nsun', '> one two\n\n> **xsix ten**\n\nsun'],
  ['- one two\n\n**six ten**\nsun', '- one two\n- **xsix ten**\n\nsun'],
  ['> sea\n\none two\n\n> **six ten**\n> sun', '> sea\n\none two\n\n**xsix ten**\n\n> sun'],
  ['one two\n\n- **six ten**\n- sun', 'one two\n\n**xsix ten**\n\n- sun']
];
for (const phone of [false, true])
  for (const [md, want] of phone ? BREAKS.slice(0, 5) : BREAKS)
    for (const keys of [[], [UNDO], [UNDO, REDO]])
      CASES.push([
        `${phone ? 'phone' : 'desktop'}: ${['enter', ...keys.map((key) => (key === UNDO ? 'undo' : 'redo'))].join(', ')} over a picked break in ${JSON.stringify(md)}`,
        async (browser, user) => {
          await edit(browser, user, phone, md, async ({ page, caret }) => {
            await caret('one two');
            await page.keyboard.press('Shift+ArrowRight');
            for (const key of ['Enter', ...keys]) await page.keyboard.press(key);
            if (keys.length === 1) {
              expect(await page.evaluate(() => !getSelection().isCollapsed), 'the break is not picked again');
              return md;
            }
            await page.keyboard.type('x');
            return want;
          });
        }
      ]);

for (const [what, md, keys, want] of [
  ...(ENGINE === 'chromium' ? [['a letter and undo leave the caret on the second line', '**one two**\n\n**six ten**', ['q', UNDO], '**one two**\n\n**xsix ten**']] : []),
  ['a letter, two undos and enter', 'one two\n\n**six ten**', [...APART, 'q', ...APART, UNDO, UNDO, 'Enter'], 'one two\n\n**xsix ten**'],
  ['a second line that starts plain keeps the look of the first', '~~one two~~\n\nsix **ten**', [], '~~one two~~\n\n~~x~~six **ten**']
])
  CASES.push([
    `enter over a picked break: ${what}`,
    async (browser, user) => {
      await edit(browser, user, false, md, async ({ page, caret }) => {
        await caret('one two');
        await page.keyboard.press('Shift+ArrowRight');
        for (const key of ['Enter', ...keys]) await page.keyboard.press(key);
        await page.keyboard.type('x');
        return want;
      });
    }
  ]);
const BREAK_PICKED = [[0, 7], [1, 0]];
const LINE_START = [[1, 0], [1, 0]];
for (const [what, md, letters, rounds] of [
  ['before a bold line', 'one two\n\n**six ten**', 'q', 1],
  ['before an italic line', 'one two\n\n*six ten*', 'q', 1],
  ['before a struck line, back and forth twice', 'one two\n\n~~six ten~~', 'q', 2],
  ['between two bold lines, with two letters', '**one two**\n\n**six ten**', 'qw', 2]
])
  CASES.push([
    `enter over a picked break ${what}: undo, redo and undo take one step each`,
    async (browser, user) => {
      await edit(browser, user, false, md, async ({ page, caret }) => {
        const look = async (step, line, pick) => {
          const now = await page.locator(INK).evaluate((el) => {
            const s = getSelection();
            const spot = (node, offset) => {
              const lines = [...el.querySelectorAll('p')];
              const at = lines.findIndex((p) => p.contains(node));
              const before = document.createRange();
              before.setStart(lines[at] ?? el, 0);
              before.setEnd(node, offset);
              return [at, before.toString().length];
            };
            return [[...el.querySelectorAll('p')].map((p) => p.textContent), [spot(s.anchorNode, s.anchorOffset), spot(s.focusNode, s.focusOffset)]];
          });
          const want = JSON.stringify([['one two', line], pick]);
          expect(JSON.stringify(now) === want, `${step} leaves ${JSON.stringify(now)}, not ${want}`);
        };
        const typed = (n) => `${letters.slice(0, n)}six ten`;
        const after = (n) => [[1, n], [1, n]];
        const all = letters.length;
        await caret('one two');
        await pressAll(page, ['Shift+ArrowRight', 'Enter', ...APART]);
        await look('enter', 'six ten', LINE_START);
        for (const letter of letters) await pressAll(page, [letter, ...APART]);
        for (let round = 1; round <= rounds; round += 1) {
          const least = round === 1 ? all - 1 : 0;
          for (let n = all - 1; n >= least; n -= 1) {
            await pressAll(page, [UNDO]);
            await look(`undo ${round} to ${n} letters`, typed(n), after(n));
          }
          for (let n = least + 1; n <= all; n += 1) {
            await pressAll(page, [REDO]);
            await look(`redo ${round} to ${n} letters`, typed(n), after(n));
          }
        }
        for (let n = all - 1; n >= 0; n -= 1) {
          await pressAll(page, [UNDO]);
          await look(`the last undo to ${n} letters`, typed(n), after(n));
        }
        await pressAll(page, [UNDO]);
        await look('the undo of the enter', 'six ten', BREAK_PICKED);
        await pressAll(page, [REDO]);
        await look('the redo of the enter', 'six ten', LINE_START);
        await pressAll(page, [UNDO, 'Enter']);
        await look('the second enter', 'six ten', LINE_START);
        await page.keyboard.type('x');
        return md.replace('six ten', 'xsix ten');
      });
    }
  ]);
for (const [what, keys] of [
  ['a letter over picked letters', ['q']],
  ['picked letters deleted', ['Backspace']]
])
  CASES.push([
    `enter over a picked break before a bold line, then ${what}: undo, redo and undo take one step each`,
    async (browser, user) => {
      await edit(browser, user, false, 'one two\n\n**six ten**', async ({ page, caret }) => {
        const picked = async (step, want) => {
          const now = await page.evaluate(() => getSelection().toString().trim());
          expect(now === want, `${step} picks ${JSON.stringify(now)}, not ${JSON.stringify(want)}`);
        };
        await caret('one two');
        await pressAll(page, ['Shift+ArrowRight', 'Enter', ...APART, 'Shift+ArrowRight', 'Shift+ArrowRight', 'Shift+ArrowRight']);
        await pressAll(page, [...keys, ...APART, UNDO]);
        await picked('the first undo', 'six');
        await pressAll(page, [REDO, UNDO]);
        await picked('the second undo', 'six');
        await pressAll(page, [UNDO]);
        await picked('the undo of the enter', '');
        await pressAll(page, ['Enter']);
        await page.keyboard.type('x');
        return 'one two\n\n**xsix ten**';
      });
    }
  ]);
CASES.push([
  'enter over a picked break keeps bold words that hold a line break',
  async (browser, user) => {
    await edit(browser, user, false, '- one two\n\n> **six ten**', async ({ page, caret }) => {
      await caret('six');
      await page.keyboard.press('Shift+Enter');
      await caret('one two');
      await page.keyboard.press('Shift+ArrowRight');
      await page.keyboard.press('Enter');
      await page.keyboard.type('x');
      return '- one two\n- **xsix**\n\n> **ten**';
    });
  }
]);

const INTO = [
  ['one two\n\n**six ten**', 5, 'one two\n\n**xten**'],
  ['one two\n\n*six ten*', 5, 'one two\n\n*xten*'],
  ['one two\n\n*six ten*', 4, 'one two\n\n*x ten*'],
  ['one two\n\nsix *ten*', 4, 'one two\n\nx *ten*'],
  ['one two\n\n**six** ten', 4, 'one two\n\nx ten'],
  ['one two\n\n~~six ten~~', 5, 'one two\n\n~~xten~~'],
  ['one two\n\n## six ten', 5, 'one two\n\n**xten**', 'one two\n\n**six ten**'],
  ['one two\n\n***six ten***', 5, 'one two\n\n***xten***'],
  ['one two\n\n**[six ten](https://x.example/a)**', 6, 'one two\n\n**x[en](https://x.example/a)**'],
  ['one two\n\n{lg|*six ten*}', 5, 'one two\n\n{lg|*xten*}'],
  ['one two\n\nsix **ten**', 5, 'one two\n\n**xten**'],
  ['**one two**\n\n*six ten*', 5, '**one two**\n\n*xten*'],
  ['one two\n**six ten**\nsun', 5, 'one two\n\n**xten**\nsun'],
  ['one two\n\nsea\n\n**six ten**', 9, 'one two\n\n**xten**'],
  ['- one two\n- **six ten**\n- sun', 5, '- one two\n- **xten**\n- sun'],
  ['> one two\n\n**six ten**', 5, '> one two\n\n> **xten**'],
  ['one two\n\n- **six ten**\n- sun', 5, 'one two\n\n**xten**\n\n- sun'],
  ['- one two\n\n> **six ten**\n> sun', 5, '- one two\n- **xten**\n\n> sun']
];
for (const phone of [false, true])
  for (const [md, picked, want, back = md] of phone ? INTO.slice(0, 5) : INTO)
    for (const keys of [[], [UNDO], [UNDO, REDO]])
      CASES.push([
        `${phone ? 'phone' : 'desktop'}: ${['enter', ...keys.map((key) => (key === UNDO ? 'undo' : 'redo'))].join(', ')} over a break and ${picked - 1} letters in ${JSON.stringify(md)}`,
        async (browser, user) => {
          await edit(browser, user, phone, md, async ({ page, caret }) => {
            await caret('one two');
            for (let i = 0; i < picked; i++) await page.keyboard.press('Shift+ArrowRight');
            const words = await page.evaluate(() => getSelection().toString());
            for (const key of ['Enter', ...keys]) await page.keyboard.press(key);
            if (keys.length === 1) {
              expect((await page.evaluate(() => getSelection().toString())) === words, 'the words are not picked again');
              return back;
            }
            await page.keyboard.type('x');
            return want;
          });
        }
      ]);
for (const [mark, picked, left] of [
  [(w) => `**${w}**`, 2, 'six ten'],
  [(w) => `*${w}*`, 2, 'six ten'],
  [(w) => `*${w}*`, 6, 'ten'],
  [(w) => `{lg|${w}}`, 6, 'ten']
])
  CASES.push([
    `enter over an empty line and ${picked - 2} letters keeps ${mark('words')}`,
    async (browser, user) => {
      await edit(browser, user, false, `one two\n\n${mark('six ten')}`, async ({ page, caret }) => {
        await caret('one two');
        await page.keyboard.press('Enter');
        await page.keyboard.press('ArrowLeft');
        for (let i = 0; i < picked; i++) await page.keyboard.press('Shift+ArrowRight');
        await page.keyboard.press('Enter');
        await page.keyboard.type('x');
        return `one two\n\n${mark(`x${left}`)}`;
      });
    }
  ]);

const LINE_BACK = 'Meta+Backspace';
const TURNED = [...PAIRS, [(w) => `**${w}**`, (w) => `*${w}*`], [(w) => `*${w}*`, (w) => `~~${w}~~`]];
if (process.platform === 'darwin')
  for (const phone of [false, true])
    for (const [a, b] of phone ? TURNED.slice(0, 3) : TURNED)
      for (const undone of [false, true]) {
        const md = `${a('one two')}\n\n${b('six ten')}`;
        CASES.push([
          `${phone ? 'phone' : 'desktop'}: cmd and backspace at the start of a line${undone ? ' and undo' : ''} in ${JSON.stringify(md)}`,
          async (browser, user) => {
            await edit(browser, user, phone, md, async ({ page, caret }) => {
              await caret('six', 0);
              await page.keyboard.press(LINE_BACK);
              if (undone) {
                await page.keyboard.press(UNDO);
                return md;
              }
              await page.keyboard.type('x');
              return a === b ? a('one twoxsix ten') : `${a('one twox')}${b('six ten')}`;
            });
          }
        ]);
      }
if (process.platform === 'darwin')
  for (const [what, md, at, want] of [
    ['in the middle of a line takes the words before it', '{lg|one two}\n\n{lg|six ten}', ['ten', 0], '{lg|one two}\n\n{lg|xten}'],
    ['at the end of a line takes the line', 'one two\n\n**six ten**\n\nsun', ['six ten'], 'one two\n\n**x**\n\nsun'],
    ['at the start of the first line takes nothing', '{lg|one two}\n\n{lg|six ten}', ['one', 0], '{lg|xone two}\n\n{lg|six ten}']
  ])
    CASES.push([
      `cmd and backspace ${what}`,
      async (browser, user) => {
        await edit(browser, user, false, md, async ({ page, caret }) => {
          await caret(...at);
          await page.keyboard.press(LINE_BACK);
          await page.keyboard.type('x');
          return want;
        });
      }
    ]);
const THREE = '{lg|summer days}\n\n{lg|winter nights}\n\n{lg|spring rain}';
const linesIn = (page) => page.locator(INK).evaluate((el) => [...el.children].map((line) => line.textContent.replace(/\u00a0/g, ' ')).join(' / '));
for (const phone of [false, true])
  for (const key of ['Enter', 'Backspace', 'Delete', 'q'])
    for (const rounds of phone ? [1] : [0, 1, 3])
      for (const forward of [false, true])
        CASES.push([
          `${phone ? 'phone' : 'desktop'}: ${key.toLowerCase()} over a picked break after ${rounds} undo and redo, then undo${forward ? ' and redo' : ''} to the end`,
          async (browser, user) => {
            const typed = ' abc';
            const middle = { Enter: 'summer d / ter nights', q: 'summer dqter nights' }[key] ?? 'summer dter nights';
            const start = 'summer days / winter nights / spring rain';
            const joined = `${middle} / spring rain${typed}`;
            await edit(browser, user, phone, THREE, async ({ page, caret }) => {
              const press = async (step) => {
                await page.keyboard.press(step);
                return linesIn(page);
              };
              await caret('rain');
              await page.keyboard.type(typed);
              for (let i = 0; i < rounds; i += 1) {
                while ((await linesIn(page)) !== start) await press(UNDO);
                while ((await linesIn(page)) !== start + typed) await press(REDO);
              }
              await caret('summer d');
              for (let i = 0; i < 7; i += 1) await page.keyboard.press('Shift+ArrowRight');
              expect((await press(key)) === joined, `the join is ${await linesIn(page)}`);
              const walk = async (step, end, right) => {
                for (let was = await linesIn(page), i = 0; was !== end; i += 1) {
                  const now = await press(step);
                  expect(now !== was && right.test(now) && i < 9, `${step} from ${was} gives ${now}`);
                  was = now;
                }
              };
              await walk(UNDO, start, /^summer days \/ winter nights \/ spring rain[ abc]*$/);
              if (!forward) return THREE;
              await walk(REDO, joined, new RegExp(`^(?:summer days / winter nights|${middle}) / spring rain[ abc]*$`));
              await page.keyboard.type('s');
              const line = { Enter: '{lg|summer d}\n\n{lg|ster nights}', q: '{lg|summer dqster nights}' }[key] ?? '{lg|summer dster nights}';
              return `${line}\n\n{lg|spring rain abc}`;
            });
          }
        ]);

for (const keys of [
  ['Enter', 'Backspace', 'Enter'],
  ['Enter', 'Backspace', 'Enter', 'Backspace'],
  ['Enter', UNDO, 'Backspace', 'Enter'],
  ['Enter', 'q', 'Backspace', 'Backspace']
])
  CASES.push([
    `${keys.join(', ').toLowerCase()} over a picked break, then undo and redo to the end`,
    async (browser, user) => {
      await edit(browser, user, false, THREE, async ({ page, caret }) => {
        await caret('rain');
        const steps = [await linesIn(page)];
        const press = async (key) => {
          await page.keyboard.press(key);
          return linesIn(page);
        };
        steps.push(await press('a'));
        await press(UNDO);
        await press(REDO);
        await caret('summer d');
        for (let i = 0; i < 7; i += 1) await page.keyboard.press('Shift+ArrowRight');
        for (const key of keys) {
          const now = await press(key);
          if (key === UNDO) steps.pop();
          else steps.push(now);
        }
        const last = steps.length - 1;
        for (const [key, by, end] of [[UNDO, -1, 0], [REDO, 1, last]])
          for (let at = last - end; at !== end;) {
            const now = await press(key);
            at += by;
            while (ENGINE === 'webkit' && at !== end && steps[at] !== now) at += by;
            expect(steps[at] === now, `${key} gives ${now}, not ${steps[at]}`);
          }
        return page.locator(INK).evaluate((el) => [...el.children].map((line) => `{lg|${line.textContent}}`).join('\n\n'));
      });
    }
  ]);

const NOTES = [
  'tickets 5 euro (*)\n(*) without tax',
  'coffee 3 (*)\ncake 4 (*)',
  'press "*" to start\n(*) not on a phone',
  'tea (**)\n(**) see **this** now',
  '*note\n5* hotel'
];
for (const phone of [false, true])
  for (const md of phone ? NOTES.slice(0, 2) : NOTES)
    CASES.push([
      `${phone ? 'phone' : 'desktop'}: a word typed keeps the footnote signs in ${JSON.stringify(md)}`,
      async (browser, user) => {
        const html = await edit(browser, user, phone, md, async ({ page, seen }) => {
          expect(seen.split('*').length === md.replaceAll('**this**', 'this').split('*').length, `the box shows ${JSON.stringify(seen)}`);
          await page.locator(INK).evaluate((el) => {
            el.focus();
            getSelection().selectAllChildren(el);
            getSelection().collapseToEnd();
          });
          await page.keyboard.type(' ok');
          return `${md} ok`;
        });
        expect(!html.includes('<em>'), `the page has ${html}`);
      }
    ]);
if (ENGINE === 'chromium')
  CASES.push([
    'footnote signs typed on two lines are there when the box opens again',
    async (browser, user) => {
      await edit(browser, user, false, 'x', async ({ page }) => {
        await page.keyboard.press('ControlOrMeta+a');
        await page.keyboard.type('tickets 5 euro (*)');
        await page.keyboard.press('Shift+Enter');
        await page.keyboard.type('(*) without tax');
        await page.locator('#about-modal-close').click();
        await page.locator('#about-block-modal').waitFor({ state: 'detached' });
        await page.locator('#about-canvas [data-block] > [role=button]').first().press('Enter');
        const seen = await page.locator(INK).innerText();
        expect(seen === 'tickets 5 euro (*)\n(*) without tax', `the box shows ${JSON.stringify(seen)}`);
        return 'tickets 5 euro (*)\n(*) without tax';
      });
    }
  ]);
const LESS = '#about-set-format-size-less';
const HOLIDAYS = [
  ['{lg|summer holidays}', 'summer'],
  ['{lg|summer holidays}', 'summer', 0],
  ['{lg|summer holidays}', 'holidays'],
  ['{lg|summer holidays}\n\n{sm|at the sea}', 'summer'],
  ['# {lg|summer holidays}', 'summer'],
  ['- {lg|summer holidays}\n- two', 'summer'],
  ['> {lg|summer holidays}', 'summer'],
  ['our **{lg|summer}** *holidays*', 'sum']
];
const screen = (page) =>
  page.locator(INK).evaluate((el) => {
    const s = getSelection();
    const spot = (node, offset) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      r.setEnd(node, offset);
      return r.toString().length;
    };
    return { html: el.innerHTML.replaceAll('&nbsp;', ' '), at: `${spot(s.anchorNode, s.anchorOffset)}-${spot(s.focusNode, s.focusOffset)}`, held: document.activeElement === el };
  });
for (const phone of [false, true])
  for (const [md, word, from] of phone ? HOLIDAYS.slice(0, 2) : HOLIDAYS)
    for (const [what, keys] of [
      ['enter and size', ['Enter', MORE]],
      ['enter, two sizes, a letter and two backspaces', ['Enter', MORE, LESS, 'q', 'Backspace', 'Backspace']],
      ['enter, a pick, size by key and a letter over it', ['Enter', 'Shift+ArrowRight', 'Shift+ArrowRight', 'ControlOrMeta+Shift+Period', 'q']]
    ])
      CASES.push([
        `${phone ? 'phone' : 'desktop'}: ${what}, each step undone and redone from ${from ?? 'the end'} of ${word} in ${JSON.stringify(md)}`,
        async (browser, user) => {
          await edit(browser, user, phone, md, async ({ page, caret }) => {
            await caret(word, from);
            const press = async (key) => {
              if (key.startsWith('#')) await page.locator(key).click();
              else await page.keyboard.press(key);
              return screen(page);
            };
            const steps = [await screen(page)];
            for (const key of keys) {
              const now = await press(key);
              if (now.html === steps.at(-1).html) {
                steps.at(-1).at = now.at;
                continue;
              }
              steps.push({ ...now, sized: key === MORE || key === LESS || key.endsWith('Period') });
              if (ENGINE === 'webkit') for (const step of [UNDO, REDO]) await press(step);
            }
            const last = steps.length - 1;
            for (const [key, by, end] of [[UNDO, -1, 0], [REDO, 1, last], [UNDO, -1, 0], [REDO, 1, last]])
              for (let at = last - end; at !== end;) {
                const now = await press(key);
                at += by;
                expect(now.held, `${key} leaves the text`);
                expect(steps[at].html === now.html, `${key} to step ${at} gives ${now.html}, not ${steps[at].html}`);
                if (steps[by < 0 ? at + 1 : at].sized) expect(steps[at].at === now.at, `${key} to step ${at} puts the caret at ${now.at}, not ${steps[at].at}`);
              }
            for (let i = 0; i < last; i += 1) await press(UNDO);
            return md;
          });
        }
      ]);
CASES.push([
  'a size that is over the limit leaves the steps before it',
  async (browser, user) => {
    await edit(browser, user, false, LONG, async ({ page, caret }) => {
      await caret('summer');
      await page.keyboard.press('Enter');
      const split = await screen(page);
      await page.locator(MORE).click();
      expect((await screen(page)).html === split.html, 'the size changed');
      await page.keyboard.press(UNDO);
      expect((await linesIn(page)) === LONG, `undo gives ${(await linesIn(page)).slice(0, 60)}`);
      return LONG;
    });
  }
]);

for (const phone of [false, true])
  for (const [md, at, pick, want, html] of [
    ...['a~~b', 'a~~b~~c'].map((end) => {
      const to = `https://x.example/${end.replaceAll('~', '%7E')}`;
      return [`see [my page](https://x.example/${end}) now`, ['now'], ['ControlOrMeta+a'], `~~see [my page](${to}) now~~`, `<p><s>see <a href="${to}">my page</a> now</s></p>`];
    }),
    ['see [page](https://x.example/a~~b) now', ['page', 0], Array(4).fill('Shift+ArrowRight'), 'see [~~page~~](https://x.example/a~~b) now', '<p>see <a href="https://x.example/a~~b"><s>page</s></a> now</p>']
  ])
    CASES.push([
      `${phone ? 'phone' : 'desktop'}: ${at[0]} struck in ${md} leaves the link a link`,
      async (browser, user) => {
        const page = await edit(browser, user, phone, md, async (box) => {
          await box.caret(...at);
          await presses(box.page, ...pick, 'ControlOrMeta+Shift+x');
          return want;
        });
        expect(page === html, `the page has ${page}`);
      }
    ]);

const SIGNED = [
  ['one two', 'two', [], ' **sun*', '*', 'one two **sun**x'],
  ['one two', 'two', [], ' *sun', '*', 'one two *sun*x'],
  ['one two', 'two', [], ' _sun', '_', 'one two *sun*x'],
  ['one two', 'two', [], ' ~~sun~', '~', 'one two ~~sun~~x'],
  ['one two', 'two', [' ', 'a', 'b', UNDO, REDO], ' **sun*', '*', 'one two ab **sun**x'],
  ['{lg|summer holidays}\n\nat the sea', 'summer', ['Enter'], '**sun*', '*', '{lg|summer}\n\n{lg|**sun**x holidays}\n\nat the sea'],
  ['{lg|summer holidays}', 'summer', [], ' **sun*', '*', '{lg|summer **sun**x holidays}'],
  ['- one\n- two', 'two', [], ' *sun', '*', '- one\n- two *sun*x'],
  ['> one', 'one', [], ' ~~sun~', '~', '> one ~~sun~~x'],
  ['one *tw\n\nsix ten', 'tw', ['Shift+ArrowRight', 'Shift+ArrowRight'], '', '*', 'one *tw*xix ten']
];
for (const phone of [false, true])
  for (const [md, word, first, typed, sign, want] of phone ? [SIGNED[0], SIGNED[5]] : SIGNED)
    CASES.push([
      `${phone ? 'phone' : 'desktop'}: ${[...first, typed + sign].join(', ')} after ${word} in ${JSON.stringify(md)} is undone and redone`,
      async (browser, user) => {
        await edit(browser, user, phone, md, async ({ page, caret }) => {
          const press = async (key) => {
            await page.keyboard.press(key);
            const now = await screen(page);
            return { ...now, html: now.html.replace(/<span(?: style="[^"]*")?>([^<]*)<\/span>/g, '$1') };
          };
          await caret(word);
          const start = await screen(page);
          for (const key of first) await press(key);
          await page.keyboard.type(typed);
          const plain = await screen(page);
          if (ENGINE === 'webkit' && typed) for (const step of [UNDO, REDO]) await press(step);
          const marked = await press(sign);
          expect(/<[bis]>/.test(marked.html), `no mark in ${marked.html}`);
          const next = await press('x');
          for (let round = 0; round < 2; round += 1) {
            const passed = [];
            let now = await press(UNDO);
            for (; now.html !== plain.html && passed.length < 4; now = await press(UNDO)) passed.push(now.html);
            expect(now.held && now.html === plain.html, `undo of the mark ends at ${now.html}, not ${plain.html}`);
            expect(passed.every((html) => html === marked.html || (!/<[bis]>/.test(html) && html.includes(sign))), `undo passes ${passed.join(' and ')}`);
            if (ENGINE === 'chromium') expect(passed.length === 2, `undo takes ${passed.length + 1} presses`);
            for (let i = 0; i < 20 && now.html !== start.html; i += 1) now = await press(UNDO);
            expect(now.html === start.html, `undo ends at ${now.html}`);
            for (let i = 0; i < 20 && now.html !== next.html; i += 1) now = await press(REDO);
            expect(now.html === next.html, `redo ends at ${now.html}`);
          }
          return want;
        });
      }
    ]);

const JAPANESE = ['n', 'に', 'にほ', '日本'];
const compose = async (page, steps = JAPANESE) => {
  const session = await page.context().newCDPSession(page);
  for (const text of steps) await session.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
  return session;
};
if (ENGINE === 'chromium')
  for (const [what, md, act] of [
    ...[JAPANESE, ['n', 'ni', 'ni h', '你好'], ['ㅎ', '하', '한']].map((steps) => [
      `composing ${steps.at(-1)} in a sized line`,
      '{lg|one two} six',
      async ({ page, caret }) => {
        await caret('two', 0);
        await (await compose(page, steps)).send('Input.insertText', { text: steps.at(-1) });
        await page.keyboard.type('x');
        return `{lg|one ${steps.at(-1)}xtwo} six`;
      }
    ]),
    [
      'composing after two enters and a backspace',
      '{lg|one} **two**',
      async ({ page, caret }) => {
        await caret('one');
        for (const key of ['Enter', 'Enter', 'Backspace']) await page.keyboard.press(key);
        await (await compose(page)).send('Input.insertText', { text: '日本' });
        return '{lg|one}\n\n**日本two**';
      }
    ],
    [
      'composing in a line that was emptied, taken back and undone',
      '1. one\n\ntwo',
      async ({ page, caret }) => {
        await caret('two');
        for (const key of [...LEFT.map(() => 'Shift+ArrowLeft'), 'Backspace', 'Backspace', UNDO]) await page.keyboard.press(key);
        await (await compose(page)).send('Input.insertText', { text: '日本' });
        return '1. one\n\n日本';
      }
    ],
    ...[
      ['**', '**efgh**', '{xl|**gh**}'],
      ['***', '***efgh***', '{xl|***gh***}']
    ].flatMap(([sign, second, rest]) =>
      ['', ', undone and done again'].map((again) => [
        `composing from one big ${sign} line into the next keeps the rest big${again}`,
        `- {xl|**abcd**}\n{xl|${second}}\nijk`,
        async ({ page, caret }) => {
          await caret('abcd', 2);
          for (let i = 0; i < 5; i += 1) await page.keyboard.press('Shift+ArrowRight');
          await (await compose(page)).send('Input.insertText', { text: '日本' });
          if (again) await pressAll(page, [UNDO, REDO, UNDO, REDO]);
          return `- {xl|**ab日本**}${rest}\n\nijk`;
        }
      ])
    ),
    [
      'backspace while composing at the start of a line joins nothing',
      TWO,
      async ({ page, caret }) => {
        await caret('two', 0);
        await compose(page, ['に']);
        await page.keyboard.press('Backspace');
        await page.keyboard.type('x');
        return '{lg|one}\n\n{lg|xtwo}';
      }
    ]
  ])
    CASES.push([what, async (browser, user) => void (await edit(browser, user, false, md, act))]);

if (ENGINE === 'chromium')
  for (const [md, steps, after] of [
    ['summer days\n\n{lg|winter nights}', JAPANESE, ''],
    ['summer days\n\n{lg|winter nights}', ['ㅎ', '하', '한'], ''],
    ['summer days\n\n{lg|winter nights}', JAPANESE, 'ab'],
    ['**summer days**\n\n{lg|winter nights}', JAPANESE, ''],
    ['{lg|summer days}\n\nwinter nights', JAPANESE, ''],
    ['{lg|summer days}\n\nwinter nights', JAPANESE, ['!', 'Backspace']],
    ['{lg|summer days}\n\nwinter nights', ['h', 'he', 'hey'], 'ab']
  ])
    CASES.push([
      `undo after enter over a break and composing ${steps.at(-1)}${after.length > 0 ? ` and ${after}` : ''} shows only lines that were there in ${JSON.stringify(md)}`,
      async (browser, user) => {
        await edit(browser, user, false, md, async ({ page, caret }) => {
          const lines = () => page.locator(INK).evaluate((el) => [...el.children].map((line) => line.textContent).join('|'));
          await caret('days');
          await pressAll(page, ['Shift+ArrowRight', 'Enter']);
          const shown = [await lines()];
          await (await compose(page, steps)).send('Input.insertText', { text: steps.at(-1) });
          shown.push(await lines());
          for (const letter of after) {
            await page.keyboard.press(letter);
            shown.push(await lines());
          }
          for (const key of [...shown.map(() => UNDO), ...shown.map(() => REDO), ...shown.map(() => UNDO)]) {
            await page.keyboard.press(key);
            await page.waitForTimeout(100);
            expect(shown.includes(await lines()), `${key} shows ${await lines()}`);
          }
          expect((await lines()) === shown[0], `the last undo shows ${await lines()}`);
          return md;
        });
      }
    ]);

const MARKED = [
  ...SAME,
  (w) => `{sm|${w}}`,
  (w) => `**${w}**`,
  (w) => `*${w}*`,
  (w) => `~~${w}~~`,
  (w) => `[${w}]${LINK}`,
  (w) => `{lg|***~~${w}~~***}`
];
const CHINESE = ['n', 'ni', 'ni h', '你好'];
const KOREAN = ['ㅎ', '하', '한'];
const plain = (html) => html.replaceAll('&nbsp;', ' ');
const presses = async (page, ...keys) => {
  for (const key of keys) await page.keyboard.press(key);
};
const wordsIn = (page) => page.locator(INK).evaluate((el) => el.innerHTML);
const commit = async (session, text) => session.send('Input.insertText', { text });
const enterKey = { key: 'Process', code: 'Enter', windowsVirtualKeyCode: 229 };
const ENDS = {
  'a commit': commit,
  'the enter key': async (session, text) => {
    await session.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...enterKey });
    await commit(session, text);
    await session.send('Input.dispatchKeyEvent', { type: 'keyUp', ...enterKey });
  }
};
const drawn = (el) => {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const runs = [];
  for (let t = walk.nextNode(); t; t = walk.nextNode()) {
    const px = Math.round(parseFloat(getComputedStyle(t.parentElement).fontSize) * 10) / 10;
    if (!t.length) continue;
    if (runs.at(-1)?.[1] === px) runs.at(-1)[0] += t.data;
    else runs.push([t.data, px]);
  }
  return runs.map(([words, px]) => `${words} ${px}`).join(', ');
};
const DELETED = ['{lg|moon stone}\n\nthe end', ['the', 1], 3, ['Backspace']];
const BIG = ['*green wet*\n\n{xl|**river tea**}', ['river', 3], 11, []];
for (const phone of [false, true])
  for (const [what, [md, at, back, keys], from, pick, want, was, now] of [
    ['two lines joined by a delete', DELETED, ['moon', 1], 0, '{lg|moon stonhe end}', 'moon ston 17.5, he end 14', 'moon stonhe end 17.5'],
    ['a word of two lines joined by a delete', DELETED, ['end', 0], 3, '{lg|moon ston}he {lg|end}', 'moon ston 17.5, he end 14', 'moon ston 17.5, he  14, end 17.5'],
    ...(ENGINE === 'chromium'
      ? [
          ['a line composed into a big bold one', BIG, ['tea', 1], 0, '{lg|*gr日本***er tea**}', 'gr日本 14, er tea 21', 'gr日本er tea 17.5'],
          ['a word of a line composed into a big bold one', BIG, ['tea', 0], 3, '*gr日本***{xl|er} {2xl|tea}**', 'gr日本 14, er tea 21', 'gr日本 14, er  21, tea 28']
        ]
      : [])
  ])
    CASES.push([
      `${phone ? 'phone' : 'desktop'}: the text size button over ${what} shows what visitors see`,
      async (browser, user) => {
        const html = await edit(browser, user, phone, md, async ({ page, caret }) => {
          const box = async (sizes, when) => {
            const seen = (await page.locator(INK).evaluate(drawn)).replaceAll('\u00a0', ' ');
            expect(seen === sizes, `${when} the box shows ${seen}`);
          };
          await caret(...at);
          await pressAll(page, [...Array(back).fill('Shift+ArrowLeft'), ...keys]);
          if (!keys.length) await commit(await compose(page), '日本');
          await box(was, 'joined');
          await caret(...from);
          await pressAll(page, Array(pick).fill('Shift+ArrowRight'));
          await page.locator(MORE).click();
          await box(now, 'after the button');
          if (ENGINE !== 'chromium') return want;
          await page.keyboard.press(UNDO);
          await box(was, 'after undo');
          await page.keyboard.press(REDO);
          await box(now, 'after redo');
          return want;
        });
        expect(!/[*{}|]/.test(html), `the page has ${html}`);
      }
    ]);
const composeOver = async (box, count, steps = JAPANESE, end = ENDS['a commit']) => {
  await over(box, 'two', count);
  const session = await compose(box.page, steps);
  await end(session, steps.at(-1));
};
const hello = async (page) => commit(await compose(page, ['h', 'he', 'hel', 'hell', 'hello']), 'hello');
const pressFace = (page) =>
  page.evaluate(() => {
    getSelection().removeAllRanges();
    document.activeElement.blur();
    document.querySelector('#about-modal-block').click();
  });
for (const phone of [false, true])
  for (const [what, md, act, want] of [
    ['a text', 'ab', [], 'abhello'],
    ['an empty text', '', [], 'hello'],
    ['two paragraphs', 'one\n\ntwo', [], 'one\n\ntwohello'],
    ['bold words', '**ab**', [], '**abhello**'],
    ['sized bold words', '{lg|**ab**}', [], '{lg|**abhello**}'],
    ['a list', '- one\n- two', [], '- one\n- twohello'],
    ['a quote', '> one\n> two', [], '> one\n> twohello'],
    ['a link', `[shop]${LINK}`, [], `[shop]${LINK}hello`],
    ['a text that ends in a smiley', 'ab 😀', [], 'ab 😀hello'],
    ['a new line at the end, after a press beside the words', '**ab**', [(page) => page.keyboard.press('Shift+Enter'), pressFace], ENGINE === 'webkit' && process.platform === 'darwin' ? '**ab**\n\n**hello**' : '**ab**\n**hello**'],
    ['an empty last line, after a press beside the words', 'ab', [(page) => page.keyboard.press('Enter'), pressFace], 'ab\n\nhello'],
    [
      'a text after the text size button without a caret',
      'ab',
      [(page) => page.evaluate(() => (getSelection().removeAllRanges(), document.activeElement.blur())), (page) => page.locator('#about-set-format-size-more').click()],
      '{lg|abhello}'
    ]
  ].slice(0, phone ? 6 : undefined))
    for (const [how, write] of ENGINE === 'chromium' ? [['composing', hello], ['typing', (page) => page.keyboard.type('hello')]] : [['typing', (page) => page.keyboard.type('hello')]])
      CASES.push([
        `${phone ? 'phone' : 'desktop'}: ${how} right after opening ${what}`,
        async (browser, user) => {
          await edit(browser, user, phone, md, async ({ page }) => {
            for (const step of act) await step(page);
            await write(page);
            return want;
          });
        }
      ]);
if (ENGINE === 'chromium') {
  for (const [i, mark] of MARKED.entries())
    for (const phone of i < 2 ? [false, true] : [false]) {
      const steps = [JAPANESE, CHINESE, KOREAN][i % 3];
      const md = `${mark('one two')}\n\n${mark('six ten')}`;
      CASES.push([
        `${phone ? 'phone' : 'desktop'}: composing ${steps.at(-1)} over a picked break in ${JSON.stringify(md)}`,
        async (browser, user) => {
          await edit(browser, user, phone, md, async (box) => {
            const was = await wordsIn(box.page);
            await composeOver(box, 7, steps);
            const now = await wordsIn(box.page);
            await box.page.keyboard.press(UNDO);
            expect((await wordsIn(box.page)) === was, `one undo leaves ${await wordsIn(box.page)}`);
            await box.page.keyboard.press(REDO);
            expect(plain(await wordsIn(box.page)) === plain(now), `redo leaves ${await wordsIn(box.page)}`);
            await box.page.keyboard.type('s');
            return mark(`one t${steps.at(-1)}sten`);
          });
        }
      ]);
    }
  for (const [what, md, count, want] of [
    ['three lines', '{lg|one two}\n\nmid\n\n{lg|six ten}', 11, '{lg|one t日本sten}'],
    ['two headings', '# {lg|one two}\n\n# {lg|six ten}', 7, '# {lg|one t日本sten}'],
    ['a heading and a line', '# {lg|one two}\n\n{lg|six ten}', 7, '**{lg|one t日本s}**{lg|ten}'],
    ['two list lines', '- {lg|one two}\n- {lg|six ten}\n- three', 7, '- {lg|one t日本sten}\n- three'],
    ['a list line and a line', '- **one two**\n\n**six ten**', 7, '- **one t日本sten**'],
    ['two sizes', '{lg|one two}\n\n{sm|six ten}', 7, '{lg|one t日本s}{sm|ten}'],
    ['a line without a mark', 'one two\n\n{xl|**six ten**}', 7, 'one t日本s{xl|**ten**}']
  ])
    CASES.push([
      `composing over ${what} in ${JSON.stringify(md)}`,
      async (browser, user) =>
        void (await edit(browser, user, false, md, async (box) => {
          await composeOver(box, count, JAPANESE, ENDS['the enter key']);
          await box.page.keyboard.type('s');
          return want;
        }))
    ]);
  for (const [what, act, want] of [
    ['ended by the enter key makes no new line', async (box) => composeOver(box, 7, JAPANESE, ENDS['the enter key']), '{lg|one t日本ten}'],
    ['and then enter splits the line once', async (box) => (await composeOver(box, 7), await box.page.keyboard.press('Enter')), '{lg|one t日本}\n\n{lg|ten}'],
    ['ended by a space keeps the space', async (box) => (await composeOver(box, 7, KOREAN), await box.page.keyboard.press('Space')), '{lg|one t한 ten}'],
    ['ended by leaving the text', async (box) => (await over(box, 'two', 7), await compose(box.page), await box.page.locator(INK).blur()), '{lg|one t日本ten}'],
    ['ended by closing the box', async (box) => (await over(box, 'two', 7), await compose(box.page)), '{lg|one t日本ten}'],
    ['with a letter taken back', async (box) => composeOver(box, 7, ['n', 'に', 'にほ', 'に', '日']), '{lg|one t日ten}'],
    ['given up is the picked words deleted', async (box) => (await over(box, 'two', 7), await compose(box.page, [...JAPANESE, ''])), '{lg|one tten}'],
    ['twice with two undos and two redos', async (box) => (await composeOver(box, 7), await commit(await compose(box.page, CHINESE), '你好'), await presses(box.page, UNDO, UNDO, REDO, REDO)), '{lg|one t日本你好ten}']
  ])
    CASES.push([
      `composing over a picked break ${what}`,
      async (browser, user) => void (await edit(browser, user, false, PICKED, async (box) => (await act(box), want)))
    ]);
  CASES.push([
    'nothing is written while composing over a picked break',
    async (browser, user) =>
      void (await edit(browser, user, false, PICKED, async (box) => {
        await box.page.locator(INK).evaluate((el) => {
          window.kinds = [];
          for (const kind of ['compositionstart', 'input', 'compositionend']) el.addEventListener(kind, (e) => window.kinds.push(e.inputType ?? e.type), true);
        });
        await composeOver(box, 7);
        const kinds = await box.page.evaluate(() => window.kinds);
        const during = kinds.slice(kinds.indexOf('compositionstart') + 1, kinds.indexOf('compositionend'));
        expect(during.length > 3 && during.every((kind) => kind === 'insertCompositionText'), `the events are ${kinds}`);
        return '{lg|one t日本ten}';
      }))
  ]);
}
const FULL = `{lg|**[one two]${LINK}**}\n\n{sm|[six ten](https://x.example/b)}\n\n`;
if (ENGINE === 'chromium')
  CASES.push([
    'composing over a picked break in a full text keeps the composed words',
    async (browser, user) => {
      const rest = 'words'.repeat(2000).slice(0, 10000 - FULL.length);
      await edit(browser, user, false, FULL + rest, async (box) => {
        await composeOver(box, 7);
        const line = (await box.page.locator(`${INK} > :first-child`).innerText()).trim();
        expect(line === 'one t日本ten', `the line is ${JSON.stringify(line)}`);
        return `{lg|**[one t]${LINK}日本**}{sm|[ten](https://x.example/b)}\n\n${rest}`;
      });
    }
  ]);
for (const text of ['日本', ''])
  CASES.push([
    `made up composing events that ${text ? 'write' : 'give up'} over a picked break keep the size`,
    async (browser, user) =>
      void (await edit(browser, user, false, PICKED, async (box) => {
        await over(box, 'two', 7);
        await box.page.locator(INK).evaluate((el, data) => {
          const tell = (type, words) => el.dispatchEvent(new CompositionEvent(type, { data: words, bubbles: true }));
          tell('compositionstart', getSelection().toString());
          el.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertCompositionText', data, bubbles: true }));
          document.execCommand(data ? 'insertText' : 'delete', false, data);
          tell('compositionend', data);
        }, text);
        await presses(box.page, UNDO, REDO);
        await box.page.keyboard.type('s');
        return `{lg|one t${text}sten}`;
      }))
  ]);

const LEANS = [
  (w) => w,
  (w) => `~~${w}~~`,
  (w) => `__${w}__`,
  (w) => `{lg|${w}}`,
  (w) => `[${w}]${LINK}`
];
const lean = (w) => `*${w}*`;
const same = (w) => w;
const typedBetween = (a, b) => {
  if (a === b && ![LEANS[1], LEANS[2]].includes(a)) return a('one tQten');
  return a === LEANS[4] ? `${a('one t')}Q${b('ten')}` : a('one tQ') + b('ten');
};
const lines = (a, b) => `${a}\n\n${b}`;
const softLines = (a, b) => `${a}\n${b}`;
const typedOver = (md, want) => [md, 7, ['Q'], want];
const breakOnly = (md, want) => [md, 'break', ['Q'], want];
const bold = (w) => `**${w}**`;
const link = (w) => `[${w}]${LINK}`;
const MEETS = [
  ...LEANS.flatMap((a) => LEANS.map((b) => typedOver(lines(lean(a('one two')), lean(b('six ten'))), lean(typedBetween(a, b))))),
  typedOver('_one two_\n\n_six ten_', '*one tQten*'),
  typedOver('*one two*\n\n_six ten_', '*one tQten*'),
  typedOver('> *one two*\n\n*six ten*', '> *one tQten*'),
  typedOver('- *one two*\n- *six ten*', '- *one tQten*'),
  typedOver('*one two*\n\n- *six ten*\n- three', '*one tQten*\n\n- three'),
  typedOver('we **go** *one two*\n*six ten* now', 'we **go** *one tQten* now'),
  ['*one two*\n\n*six ten*', 7, ['Backspace'], '*one tten*'],
  ['*one two*\n\n*six ten*', 7, ['Delete'], '*one tten*'],
  ['*one two*\n\n*six ten*', 'break', ['Backspace'], '*one twosix ten*'],
  ['*~~one two~~*\n*~~six ten~~*', 'start', ['Backspace'], '*~~one two~~~~six ten~~*'],
  ['*~~one two~~*\n*~~six ten~~*', 'end', ['Delete'], '*~~one two~~~~six ten~~*'],
  ['***one** x **two***', 'middle', ['Backspace'], '***onetwo***'],
  ...[lines, softLines, (a, b) => `- ${a}\n- ${b}`, (a, b) => `> ${a}\n\n${b}`].flatMap((text) => [
    typedOver(text(link('one two'), link('six ten')), text('', '').replace(/\n[^]*/, '') + link('one tQten')),
    typedOver(text(bold(link('one two')), bold(link('six ten'))), text('', '').replace(/\n[^]*/, '') + bold(link('one tQten')))
  ]),
  ...[same, bold, (w) => `~~${w}~~`, (w) => `***${w}***`, (w) => `~~**${w}**~~`, (w) => `{lg|**${w}**}`].map((mark) =>
    breakOnly(softLines(mark('one two'), mark('six ten')), mark === same ? 'one twoQsix ten' : mark('one twoQ') + mark('six ten'))
  ),
  breakOnly('*one two*\n*six ten*', '*one twoQsix ten*'),
  breakOnly('***one two***\n**six ten**', '***one twoQ*****six ten**')
];
const typedIn = (html) => html.replace(/<[^>]*>/g, '');
const pickFor = async (box, how) => {
  if (how === 'start') return box.caret('six', 0);
  if (how === 'end') return box.caret('two');
  if (how === 'middle') return box.caret('one').then(() => presses(box.page, ...Array(3).fill('Shift+ArrowRight')));
  if (how !== 'break') return over(box, 'two', how);
  await box.caret('two');
  return box.page.keyboard.press('Shift+ArrowRight');
};
for (const [i, [md, how, keys, want]] of MEETS.entries())
  for (const phone of i % 6 === 0 ? [false, true] : [false])
    CASES.push([
      `${phone ? 'phone' : 'desktop'}: marks that meet after ${keys} over ${how} in ${JSON.stringify(md)}`,
      async (browser, user) => {
        const page = await edit(browser, user, phone, md, async (box) => {
          await pickFor(box, how);
          await presses(box.page, ...keys);
          return want;
        });
        expect(!/[*_~{}[\]]/.test(typedIn(page)), `the page has ${page}`);
      }
    ]);
for (const [md, how] of [[lines(link('one two'), link('six ten')), 7], [softLines(link('one two'), link('six ten')), 7], [softLines(bold('one two'), bold('six ten')), 'break']])
  CASES.push([
    `one undo and one redo of a letter over ${how} in ${JSON.stringify(md)}`,
    async (browser, user) =>
      void (await edit(browser, user, false, md, async (box) => {
        const was = await wordsIn(box.page);
        await pickFor(box, how);
        const picked = await selected(box.page);
        await box.page.keyboard.press('Q');
        const now = await wordsIn(box.page);
        await box.page.keyboard.press(UNDO);
        expect((await wordsIn(box.page)) === was, `one undo leaves ${await wordsIn(box.page)}`);
        expect((await selected(box.page)) === picked, `one undo picks ${JSON.stringify(await selected(box.page))}`);
        await box.page.keyboard.press(REDO);
        expect(plain(await wordsIn(box.page)) === plain(now), `redo leaves ${await wordsIn(box.page)}`);
        await box.page.keyboard.type('s');
        return how === 7 ? link('one tQsten') : bold('one twoQs') + bold('six ten');
      }))
  ]);
if (ENGINE === 'chromium')
  for (const [mark, want] of [[lean, lean('one t日本ten')], [link, link('one t日本ten')], [bold, bold('one t日本') + bold('ten')]])
    CASES.push([
      `composing over a picked break in ${JSON.stringify(softLines(mark('one two'), mark('six ten')))}`,
      async (browser, user) => void (await edit(browser, user, false, softLines(mark('one two'), mark('six ten')), async (box) => (await composeOver(box, 7), want)))
    ]);

const composeBreak = async (box, steps, end = steps.at(-1)) => {
  const session = await compose(box.page, steps);
  if (end) await commit(session, end);
};
const pickRight = (from, count) => async ({ page, caret }) => {
  await caret(from);
  await presses(page, ...Array(count).fill('Shift+ArrowRight'));
};
const unsized = (html) => plain(html).replaceAll(' style="font-size: 0.875rem;"', '');
const onlyBreak = pickRight('two', 1);
const afterKeys =
  (...keys) =>
  async ({ page, caret }) => {
    await caret('two');
    await presses(page, ...keys);
  };
if (ENGINE === 'chromium') {
  const GIVEN_UP = [...JAPANESE, ''];
  const OVER_BREAK = [
    ['two plain lines', lines('one two', 'six ten'), onlyBreak, (w) => `one two${w}six ten`],
    ['two bold lines', lines(bold('one two'), bold('six ten')), onlyBreak, (w) => bold(`one two${w}`) + bold('six ten')],
    ['two sized lines', lines('{lg|one two}', '{lg|six ten}'), onlyBreak, (w) => `{lg|one two${w}six ten}`],
    ['a list line and a line', lines('- one two', 'six ten'), onlyBreak, (w) => `- one two${w}six ten`],
    ['a line and a list line', lines('one two', '- six ten\n- end'), onlyBreak, (w) => `one two${w}six ten\n\n- end`],
    ['two list lines', '- one two\n- six ten\n- end', onlyBreak, (w) => `- one two${w}six ten\n- end`],
    ['two quotes', '> one two\n\n> six ten', onlyBreak, (w) => `> one two${w}six ten`],
    ['a break and the letter before it', lines('one two', 'six ten'), pickRight('one tw', 2), (w) => `one tw${w}six ten`],
    ['a break and the letter after it', lines('one two', 'six ten'), pickRight('two', 2), (w) => `one two${w}ix ten`],
    ['an empty line and its break', lines('one two', 'six ten'), afterKeys('Enter', 'Shift+ArrowRight'), (w) => `one two\n\n${w}six ten`],
    ['a break after a space', lines('one two', 'six ten'), afterKeys('Space', 'Shift+ArrowRight'), (w) => `one two ${w}six ten`]
  ];
  for (const [i, [what, md, take, want]] of OVER_BREAK.entries())
    for (const phone of i === 0 ? [false, true] : [false])
      for (const steps of i < 4 ? [JAPANESE, CHINESE, KOREAN, GIVEN_UP] : [[JAPANESE, CHINESE, KOREAN][i % 3], GIVEN_UP])
        CASES.push([
          `${phone ? 'phone' : 'desktop'}: composing ${steps.at(-1) || 'and giving up'} over ${what} in ${JSON.stringify(md)} joins the lines, one undo parts them`,
          async (browser, user) =>
            void (await edit(browser, user, phone, md, async (box) => {
              await take(box);
              const [was, picked] = [await wordsIn(box.page), await selected(box.page)];
              await composeBreak(box, steps);
              const now = await wordsIn(box.page);
              for (const time of ['first', 'second']) {
                await box.page.keyboard.press(UNDO);
                expect((await wordsIn(box.page)) === was, `the ${time} undo leaves ${await wordsIn(box.page)}`);
                expect((await selected(box.page)) === picked, `the ${time} undo picks ${JSON.stringify(await selected(box.page))}`);
                await box.page.keyboard.press(REDO);
                expect(unsized(await wordsIn(box.page)) === unsized(now), `the ${time} redo leaves ${await wordsIn(box.page)}`);
              }
              await box.page.keyboard.type('s');
              return want(`${steps.at(-1)}s`);
            }))
        ]);
  for (const [what, md, from, end] of [
    ['the only line', 'one two', 'two', (w) => `one two${w}`],
    ['the last line', lines('one two', 'six ten'), 'ten', (w) => lines('one two', `six ten${w}`)],
    ['the first line', lines('one two', 'six ten'), 'two', (w) => lines(`one two${w}`, 'six ten')],
    ['a bold line', bold('one two'), 'two', (w) => bold(`one two${w}`)],
    ['a sized line', '{lg|one two}', 'two', (w) => `{lg|one two${w}}`],
    ['a list line', '- one two\n- six ten', 'ten', (w) => `- one two\n- six ten${w}`],
    ['a line before a list', lines('one two', '- six ten'), 'two', (w) => lines(`one two${w}`, '- six ten')],
    ['a quote', '> one two', 'two', (w) => `> one two${w}`]
  ])
    for (const [how, keys] of [
      ['enter and a letter', ['Enter', 'x', UNDO]],
      ['enter and a letter, done, redone and undone', ['Enter', 'x', UNDO, REDO, UNDO]],
      ['a second new line', ['Enter', 'x', 'Enter', 'y', UNDO, UNDO]]
    ])
      for (const [write, words] of [
        [(box) => composeBreak(box, JAPANESE), '日本'],
        [(box) => box.page.keyboard.type('q'), 'q']
      ])
        CASES.push([
          `${words} after the undo of ${how} at the end of ${what} in ${JSON.stringify(md)} stands there once`,
          async (browser, user) =>
            void (await edit(browser, user, false, md, async (box) => {
              await box.caret(from);
              await presses(box.page, ...keys);
              await write(box);
              return end(words);
            }))
        ]);
  for (const [what, md, from, count, want] of [
    ['one space', 'one two', 'one', 1, 'oneWtwo'],
    ['one letter', 'one two', 'one t', 1, 'one tWo'],
    ['a word', 'one two six', 'one ', 3, 'one W six'],
    ['a word in a sized line', '{lg|one two six}', 'one ', 3, '{lg|one W six}'],
    ['a word in a bold line', bold('one two six'), 'one ', 3, bold('one W six')],
    ['a word in a list line', '- one two six\n- end', 'one ', 3, '- one W six\n- end'],
    ['a bold word', `one ${bold('two')} six`, 'one ', 3, `one ${bold('W')} six`],
    ['a word and the space before it', 'one two six', 'one', 4, 'oneW six'],
    ['a caret inside a word', 'one two six', 'one t', 0, 'one tWwo six'],
    ['a caret at a word', '- one two six\n- end', 'one ', 0, '- one Wtwo six\n- end']
  ])
    for (const steps of [JAPANESE, ['x'], ['n', 'に'], GIVEN_UP])
      for (const undos of steps === JAPANESE ? [1, 2] : [1])
        CASES.push([
          `a letter after ${undos} undo of ${steps.at(-1) || 'given up words'} composed over ${what} in ${JSON.stringify(md)} takes only what was picked`,
          async (browser, user) =>
            void (await edit(browser, user, false, md, async (box) => {
              await pickRight(from, count)(box);
              const [was, picked] = [await wordsIn(box.page), await selected(box.page)];
              await composeBreak(box, steps);
              await presses(box.page, UNDO, ...(undos > 1 ? [REDO, UNDO] : []));
              expect((await wordsIn(box.page)) === was, `the undo leaves ${await wordsIn(box.page)}`);
              expect((await selected(box.page)) === picked, `the undo picks ${JSON.stringify(await selected(box.page))}`);
              await box.page.keyboard.type('W');
              return want;
            }))
        ]);
  for (const [keys, want] of [
    [['Enter'], 'one twWo six'],
    [['x'], 'one twWo six'],
    [['ArrowLeft', 'Enter'], 'one tWwo six']
  ])
    CASES.push([
      `a letter after the undo of ${keys.join(', ')} and a word composed inside a line takes nothing`,
      async (browser, user) =>
        void (await edit(browser, user, false, 'one two six', async ({ page, caret }) => {
          await caret('one tw');
          await presses(page, ...keys);
          await composeBreak({ page }, JAPANESE);
          for (let i = 0; i < 3 && plain(await wordsIn(page)) !== '<p>one two six</p>'; i += 1) await page.keyboard.press(UNDO);
          await page.keyboard.type('W');
          return want;
        }))
    ]);
  const caretIn = (page) =>
    page.locator(INK).evaluate((el) => {
      const at = getSelection().getRangeAt(0);
      const spots = [[at.startContainer, at.startOffset], [at.endContainer, at.endOffset]].map(([node, offset]) => {
        const before = document.createRange();
        before.setStart(el, 0);
        before.setEnd(node, offset);
        const part = before.cloneContents();
        return el === node ? 'no line' : part.textContent.length + part.querySelectorAll('br,p,li,blockquote').length;
      });
      return spots.join(' to ');
    });
  const picks = async (box) => [await wordsIn(box.page), await selected(box.page), await caretIn(box.page)];
  const backTo = async (box, [words, picked, at]) => {
    const now = await picks(box);
    expect(now[0] === words, `the undo leaves ${now[0]}`);
    expect(now[1] === picked, `the undo picks ${JSON.stringify(now[1])}`);
    expect(now[2] === at, `the undo puts the caret at ${now[2]}, not ${at}`);
  };
  const wordHere = (box) => composeBreak(box, JAPANESE);
  const givenUp = (box) => composeBreak(box, GIVEN_UP);
  const INSIDE = [
    ['a line', 'one two six', pickRight('one tw', 0), 'one twWo six'],
    ['a bold line', bold('one two six'), pickRight('one', 0), bold('oneW two six')],
    ['a list line', '- one two six\n- end', pickRight('one', 0), '- oneW two six\n- end'],
    ['a sized line', '{lg|one two six}', pickRight('one', 0), '{lg|oneW two six}'],
    ['a line with letters picked', 'one two six', pickRight('one ', 3), 'one W six']
  ];
  for (const [what, md, take, want] of INSIDE)
    for (const [how, write] of [
      ['a letter', (box) => box.page.keyboard.type('x')],
      ['a composed word', wordHere],
      ['a word given up', givenUp]
    ])
      CASES.push([
        `undo of enter and ${how} inside ${what} in ${JSON.stringify(md)} goes back to where enter was pressed`,
        async (browser, user) =>
          void (await edit(browser, user, false, md, async (box) => {
            await take(box);
            const was = await picks(box);
            await box.page.keyboard.press('Enter');
            await write(box);
            for (let i = 0; i < 3 && (i === 0 || (await wordsIn(box.page)) !== was[0]); i += 1) await box.page.keyboard.press(UNDO);
            await backTo(box, was);
            await box.page.keyboard.type('W');
            return want;
          }))
      ]);
  for (const [key, name, sign] of [
    ['ControlOrMeta+b', 'bold', '**'],
    ['ControlOrMeta+i', 'italic', '*'],
    ['ControlOrMeta+Shift+x', 'struck', '~~']
  ])
    for (const md of ['one two', lines('one two', 'end'), `one ${sign}two${sign}`])
      for (const [how, write] of [
        ['composed', wordHere],
        ['given up', givenUp]
      ])
        CASES.push([
          `undo of a word ${how} after ${name} was pressed at the end of a line in ${JSON.stringify(md)} picks no letters`,
          async (browser, user) =>
            void (await edit(browser, user, false, md, async (box) => {
              await box.caret('two');
              const was = await picks(box);
              await box.page.keyboard.press(key);
              await write(box);
              await box.page.keyboard.press(UNDO);
              await backTo(box, was);
              return md;
            }))
        ]);
  const sides = (count) => pickRight('one t', count);
  for (const [what, md, take] of [
    ['two plain lines', lines('one two', 'six ten'), sides(4)],
    ['three lines', lines('one two', 'mid', 'six ten'), sides(8)],
    ['two list lines', '- one two\n- six ten', sides(4)],
    ['two quotes', '> one two\n\n> six ten', sides(4)],
    ['two sized lines', lines('{lg|one two}', '{lg|six ten}'), sides(4)],
    ['a soft new line', 'one two\nsix ten', sides(4)],
    ['a soft new line alone', 'one two\nsix ten', onlyBreak],
    ['a soft new line in a sized line', '{lg|one two}\n{lg|six ten}', sides(4)]
  ])
    for (const [how, write] of [
      ['composed', wordHere],
      ['given up', givenUp]
    ])
      CASES.push([
        `undo of a word ${how} over ${what} in ${JSON.stringify(md)} picks what was picked before`,
        async (browser, user) =>
          void (await edit(browser, user, false, md, async (box) => {
            await take(box);
            const was = await picks(box);
            await write(box);
            for (const keys of [[UNDO], [REDO, UNDO]]) {
              await presses(box.page, ...keys);
              await backTo(box, was);
            }
            return md;
          }))
      ]);
  CASES.push([
    'an accent made with the option key over a picked break joins the lines',
    async (browser, user) => void (await edit(browser, user, false, lines('one two', 'six ten'), async (box) => (await onlyBreak(box), await composeBreak(box, ['´'], 'é'), 'one twoésix ten')))
  ]);
  CASES.push([
    'a word composed over a break that was joined, parted and picked again joins the lines again',
    async (browser, user) =>
      void (await edit(browser, user, false, lines('one two', 'six ten'), async (box) => {
        await onlyBreak(box);
        await composeBreak(box, JAPANESE);
        await box.page.keyboard.press(UNDO);
        await composeBreak(box, KOREAN);
        return 'one two한six ten';
      }))
  ]);
}

const looks = (root) =>
  root.evaluate((el) => {
    const seen = [];
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let t = walk.nextNode(); t; t = walk.nextNode()) {
      const { fontWeight, fontStyle } = getComputedStyle(t.parentElement);
      let struck = false;
      for (let up = t.parentElement; up !== el.parentElement; up = up.parentElement) struck ||= getComputedStyle(up).textDecorationLine.includes('line-through');
      for (const c of t.data) if (/[a-z]/i.test(c)) seen.push(c + (Number(fontWeight) >= 600 ? 'b' : '') + (fontStyle === 'italic' ? 'i' : '') + (struck ? 's' : ''));
    }
    return seen.join(' ');
  });
const MARK_KEYS = [['b', bold], ['i', lean], ['Shift+x', (w) => `~~${w}~~`]];
for (const [key, mark] of MARK_KEYS)
  for (const [what, md, from, count, more, want] of [
    ['one of two sized words', mark('{sm|c}{xs|de}'), 'de', 2, [], `${mark('{sm|c}')}{xs|de}`],
    ['one of two sized words, undone and redone,', mark('{sm|c}{xs|de}'), 'de', 2, [UNDO, REDO], `${mark('{sm|c}')}{xs|de}`],
    ['one of two sized words, undone,', mark('{sm|c}{xs|de}'), 'de', 2, [UNDO], mark('{sm|c}{xs|de}')],
    ['the middle one of three sized words', mark('{sm|ab}{xl|cd}{xs|ef}'), 'cd', 2, [], `${mark('{sm|ab}')}{xl|cd}${mark('{xs|ef}')}`],
    ['a sized word before a link', mark(`{sm|cd}[ef]${LINK}`), 'cd', 2, [], `{sm|cd}${mark(`[ef]${LINK}`)}`]
  ])
    CASES.push([
      `${key} takes the look off ${what} in ${JSON.stringify(md)} and leaves the rest`,
      async (browser, user) => {
        let shown = '';
        const html = await edit(browser, user, false, md, async ({ page, caret }) => {
          await caret(from, 0);
          for (let i = 0; i < count; i += 1) await page.keyboard.press('Shift+ArrowRight');
          await presses(page, `ControlOrMeta+${key}`, ...more);
          shown = await looks(page.locator(INK));
          return want;
        });
        const context = await browser.newContext();
        const page = await context.newPage();
        await page.setContent(`<div id="live">${html}</div>`);
        const live = await looks(page.locator('#live'));
        await context.close();
        expect(live === shown, `the editor shows ${shown}, the page ${live}`);
      }
    ]);

const TO_BREAK = { and: ['Shift+ArrowLeft'], here: ['Shift+ArrowRight'] };
for (const phone of [false, true])
  for (const [key, mark] of MARK_KEYS)
    for (const [how, at, keys, joint] of [
      ['a picked break deleted', 'and', ['Backspace'], ''],
      ['a picked break deleted, undone and redone', 'and', ['Backspace', UNDO, REDO], ''],
      ['a break picked from the line above and deleted', 'here', ['Delete'], ''],
      ['a letter typed over a picked break', 'and', ['k'], 'k'],
      ['a word pasted over a picked break', 'and', [], ' elk ']
    ])
      CASES.push([
        `${phone ? 'phone' : 'desktop'}: ${how}, ${key} on all and off one word is saved as shown`,
        async (browser, user) => {
          let shown = '';
          const html = await edit(browser, user, phone, `plain words here\n\nand ${mark('moss')} too`, async ({ page, caret }) => {
            await caret(at, at === 'and' ? 0 : at.length);
            await pressAll(page, [...TO_BREAK[at], ...keys]);
            if (!keys.length)
              await page.evaluate(
                ([where, text]) => {
                  const data = new DataTransfer();
                  data.setData('text/plain', text);
                  document.querySelector(where).dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
                },
                [INK, joint]
              );
            await pressAll(page, ['ControlOrMeta+a', `ControlOrMeta+${key}`]);
            await caret('too', 0);
            await pressAll(page, ['Shift+ArrowRight', 'Shift+ArrowRight', 'Shift+ArrowRight', `ControlOrMeta+${key}`]);
            shown = await looks(page.locator(INK));
            return `${mark(`plain words here${joint}and moss`)} too`;
          });
          const context = await browser.newContext();
          const page = await context.newPage();
          await page.setContent(`<div id="live">${html}</div>`);
          const live = await looks(page.locator('#live'));
          await context.close();
          expect(live === shown, `the editor shows ${shown}, the page ${live}`);
        }
      ]);

const sizesOf = (root) =>
  root.evaluate((el) => {
    const seen = [];
    const base = parseFloat(getComputedStyle(el).fontSize);
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let t = walk.nextNode(); t; t = walk.nextNode()) {
      const size = (parseFloat(getComputedStyle(t.parentElement).fontSize) / base).toFixed(2);
      for (const c of t.data) if (/[a-z]/i.test(c)) seen.push(c + size);
    }
    return seen.join(' ');
  });
const WORD_ON = WORD_BACK.replace('Backspace', 'Delete');
for (const [md, want] of [
  ['{lg|nop}\n\n{xl|abcd}', '{lg|nop}{xl|cd}'],
  ['nop\n\n{xs|abcd}', 'nop{xs|cd}'],
  ['- {lg|nop}\n- {2xl|abcd}', '- {lg|nop}{2xl|cd}'],
  ...(ENGINE === 'webkit' ? [['{lg|nop}\n\n{2xl|{sm|abcd}}', '{lg|nop}{sm|cd}']] : [])
])
  for (const keys of [[WORD_BACK], [WORD_ON], ...(process.platform === 'darwin' ? [[LINE_BACK]] : []), [WORD_BACK, UNDO, REDO], [WORD_BACK, UNDO]])
    CASES.push([
      `${keys.join(', ')} over a pick into a sized line of ${JSON.stringify(md)} keeps the size of the rest`,
      async (browser, user) => {
        let shown = '';
        await edit(browser, user, false, md, async ({ page, caret }) => {
          await caret('nop');
          for (let i = 0; i < 3; i += 1) await page.keyboard.press('Shift+ArrowRight');
          await presses(page, ...keys);
          shown = await sizesOf(page.locator(INK));
          return keys.at(-1) === UNDO ? md : want;
        });
        const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block', ignoreHTTPSErrors: true });
        const page = await context.newPage();
        await page.goto(`${BASE}/about-me/${user.name}`, { waitUntil: 'domcontentloaded' });
        const words = page.locator(`#about-${user.name}-b0 .about-md`);
        await words.waitFor();
        const live = await sizesOf(words);
        await context.close();
        expect(live === shown, `the editor shows ${shown}, the page ${live}`);
      }
    ]);

const SEE = [(w) => `{lg|${w}}`, (w) => `{sm|${w}}`, (w) => `{2xl|{sm|${w}}}`, (w) => `{lg|{lg|${w}}}`];
const thrice = (key) => [key, key, key];
const RETYPED = [
  ['a wrong letter on a new line taken back', (m) => m('see'), ['Enter', 'x', 'Backspace'], (m) => `${m('see')}\n\n${m('at sea')}`],
  ['a word at the end of a line taken back', (m) => `one ${m('see')}`, thrice('Backspace'), (m) => `one ${m('at sea')}`],
  ['a line taken back', (m) => `${m('one')}\n\n${m('see')}`, thrice('Backspace'), (m) => `${m('one')}\n\n${m('at sea')}`],
  ['a word deleted back', (m) => `${m('one')}\n\n${m('see')}`, [WORD_BACK], (m) => `${m('one')}\n\n${m('at sea')}`],
  ['a list line taken back', (m) => `- ${m('one')}\n- ${m('see')}`, thrice('Backspace'), (m) => `- ${m('one')}\n- ${m('at sea')}`],
  ['all words deleted', (m) => m('see'), ['ControlOrMeta+a', 'Backspace'], (m) => m('at sea')]
];
for (const phone of [false, true])
  for (const mark of phone ? SEE.slice(0, 1) : SEE)
    for (const [what, text, keys, want] of RETYPED) {
      const md = text(mark);
      CASES.push([
        `${phone ? 'phone' : 'desktop'}: ${what} and another word typed in ${JSON.stringify(md)}`,
        async (browser, user) =>
          void (await edit(browser, user, phone, md, async (box) => {
            await box.caret('see');
            await presses(box.page, ...keys);
            await box.page.keyboard.type('at sea');
            return want(mark);
          }))
      ]);
    }
for (const mark of SEE)
  CASES.push([
    `undo and redo of a word typed again in ${JSON.stringify(mark('see'))}`,
    async (browser, user) =>
      void (await edit(browser, user, false, mark('see'), async (box) => {
        const was = await wordsIn(box.page);
        await box.caret('see');
        await presses(box.page, ...thrice('Backspace'));
        await box.page.keyboard.type('at sea');
        const now = await wordsIn(box.page);
        await presses(box.page, ...Array(10).fill(UNDO));
        expect((await wordsIn(box.page)) === was, `undo leaves ${await wordsIn(box.page)}`);
        await presses(box.page, ...Array(10).fill(REDO));
        expect((await wordsIn(box.page)) === now, `redo leaves ${await wordsIn(box.page)}`);
        await box.page.keyboard.type('s');
        return mark('at seas');
      }))
  ]);

CASES.push([
  'a sized letter typed again in a text of exactly 10,000 letters',
  async (browser, user) => {
    const rest = `${'words '.repeat(1700).slice(0, 9990)}see `;
    const full = `${rest}{lg|a}`;
    expect(full.length === 10_000, `the text is ${full.length}`);
    await edit(browser, user, false, full, async (box) => {
      await box.caret('a');
      await presses(box.page, 'Backspace');
      await box.page.keyboard.type('b');
      return `${rest}{lg|b}`;
    });
  }
]);

CASES.push([
  'many lines pasted over a sized word taken back look as they are saved',
  async (browser, user) =>
    void (await edit(browser, user, false, '{lg|see}', async ({ page, caret }) => {
      await caret('see');
      await presses(page, ...thrice('Backspace'));
      const words = Array.from({ length: 230 }, (_, i) => `line ${i}`);
      const large = await page.evaluate(
        ([where, text]) => {
          const clipboardData = new DataTransfer();
          clipboardData.setData('text/plain', text);
          const el = document.querySelector(where);
          el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
          const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          const found = [];
          for (let t = walk.nextNode(); t; t = walk.nextNode()) if (parseFloat(getComputedStyle(t.parentElement).fontSize) > 15) found.push(t.data);
          return found;
        },
        [INK, words.join('\n')]
      );
      expect(large.length === 200, `${large.length} lines are large`);
      return words.map((line) => (large.includes(line) ? `{lg|${line}}` : line)).join('\n\n');
    }))
]);
CASES.push([
  'a sized word dragged to the end of its line keeps its size',
  async (browser, user) =>
    void (await edit(browser, user, false, 'one {lg|big see} two', async ({ page }) => {
      await page.waitForTimeout(800);
      const [from, to] = await page.evaluate((where) => {
        const el = document.querySelector(where);
        el.focus();
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const spots = {};
        for (let t = walk.nextNode(); t; t = walk.nextNode())
          for (const word of ['see', 'two']) {
            const i = t.data.indexOf(word);
            if (i < 0) continue;
            const r = document.createRange();
            r.setStart(t, i);
            r.setEnd(t, i + 3);
            if (word === 'see') getSelection().setBaseAndExtent(t, i, t, i + 3);
            spots[word] = r.getBoundingClientRect();
          }
        const middle = (box) => box.top + box.height / 2;
        return [
          [(spots.see.left + spots.see.right) / 2, middle(spots.see)],
          [spots.two.right + 4, middle(spots.two)]
        ];
      }, INK);
      await drag(page, from, to);
      return 'one {lg|big} two{lg|see}';
    }))
]);
const LARGE = '{lg|one two}\n\n{lg|six ten}\n\nend';
const JOINED = ENGINE === 'chromium' ? '}{lg|' : '';
for (const [md, [from, start, to, end], text, want] of [
  [LARGE, ['two', 1, 'six', 2], 'pp', `{lg|one tpp${JOINED}x ten}\n\nend`],
  [LARGE, ['two', 3, 'six', 0], 'pp', `{lg|one twopp${JOINED}six ten}\n\nend`],
  [LARGE, ['two', 1, 'six', 2], 'a\nb', '{lg|one ta}\n\n{lg|bx ten}\n\nend'],
  [LARGE, ['two', 3, 'six', 0], 'a\nb', '{lg|one twoa}\n\n{lg|bsix ten}\n\nend'],
  ['one two\n\n{lg|six ten}', ['two', 3, 'six', 0], 'pp', 'one twopp{lg|six ten}'],
  ['one two\n\n{lg|six ten}', ['two', 3, 'six', 0], 'a\nb', 'one twoa\n\n{lg|bsix ten}'],
  ['> {lg|one two}\n\n> {lg|six ten}', ['two', 1, 'six', 2], 'a\nb', '> {lg|one ta}\n\n> {lg|bx ten}'],
  ['**one two**\n**six ten**', ['two', 1, 'six', 2], 'a\nb', '**one ta**\n\n**bx ten**'],
  ['one two\n\n{lg|**six ten**}', ['two', 1, 'six', 2], 'a\nb', 'one ta\n\n**{lg|bx ten}**'],
  ['one two\n\n{lg|**six ten**}\n\nend', ['two', 3, 'six', 0], 'a\nb\nc', 'one twoa\n\n**{lg|b}**\n\n**{lg|csix ten}**\n\nend'],
  ['one two\n\n{lg|**six ten**}\n\nend', ['two', 1, 'six', 2], 'a\nb\nc', 'one ta\n\n**{lg|b}**\n\n**{lg|cx ten}**\n\nend'],
  ['one two\n\n{lg|**six ten**}\n\nend', ['two', 3, 'six', 0], 'a\nb\nc\nd', 'one twoa\n\n**{lg|b}**\n\n**{lg|c}**\n\n**{lg|dsix ten}**\n\nend'],
  ['one two\n\n{xl|*six ten*}\n\nend', ['two', 3, 'six', 0], 'a\nb\nc', 'one twoa\n\n*{xl|b}*\n\n*{xl|csix ten}*\n\nend'],
  ['one two\n\n{lg|~~six ten~~}\n\nend', ['two', 3, 'six', 0], 'a\nb\nc', 'one twoa\n\n~~{lg|b}~~\n\n~~{lg|csix ten}~~\n\nend'],
  ['one two\n\n{lg|**six ten**}', ['two', 1, 'six', 2], 'pp', ENGINE === 'chromium' ? 'one tpp**{lg|x ten}**' : 'one tpp{lg|**x ten**}']
])
  for (const [how, keys] of [
    ['', []],
    [', undo and redo', [UNDO, REDO]],
    [' and undo', [UNDO]]
  ])
    CASES.push([
      `${JSON.stringify(text)} pasted over a pick from ${from} ${start} to ${to} ${end}${how} in ${JSON.stringify(md)}`,
      async (browser, user) =>
        void (await edit(browser, user, false, md, async ({ page }) => {
          const looks = () =>
            page.evaluate((where) => {
              const walk = document.createTreeWalker(document.querySelector(where), NodeFilter.SHOW_TEXT);
              const found = [];
              for (let t = walk.nextNode(); t; t = walk.nextNode()) for (const letter of t.data.replace(/[\s\u200b]/g, '')) found.push(letter + parseFloat(getComputedStyle(t.parentElement).fontSize));
              return found;
            }, INK);
          const before = await looks();
          await page.evaluate(
            ([where, first, i, last, j, words]) => {
              const el = document.querySelector(where);
              el.focus();
              const spot = (word, at) => {
                const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
                for (let t = walk.nextNode(); t; t = walk.nextNode()) if (t.data.includes(word)) return [t, t.data.indexOf(word) + at];
                throw new Error(`no ${word}`);
              };
              getSelection().setBaseAndExtent(...spot(first, i), ...spot(last, j));
              const clipboardData = new DataTransfer();
              clipboardData.setData('text/plain', words);
              el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
            },
            [INK, from, start, to, end, text]
          );
          const pasted = await looks();
          expect(`${pasted.slice(-4)}` === `${before.slice(-4)}`, `the paste leaves ${pasted}, not ${before}`);
          await presses(page, ...keys);
          const now = await looks();
          expect(`${now}` === `${keys.length === 1 ? before : pasted}`, `the box shows ${now}`);
          return keys.length === 1 ? md : want;
        }))
    ]);

for (const [what, md, at, keys, want, html] of [
  ['backspace before a star under an italic line', '*summer sale*\n\n*without tax', ['*without', 0], ['Backspace'], '*summer sale*\\*without tax', '<p><em>summer sale</em>*without tax</p>'],
  ['delete after an italic line over a star', '*summer sale*\n*without tax', ['sale'], ['Delete'], '*summer sale*\\*without tax', '<p><em>summer sale</em>*without tax</p>'],
  ['a star and a letter typed after italic words', '*5 euro*', ['euro'], ['ControlOrMeta+i', '*', 'a'], '*5 euro*\\*a', '<p><em>5 euro</em>*a</p>'],
  ['a letter typed after stars kept with a backslash', 'my \\*star\\* here', ['here'], ['s'], 'my \\*star\\* heres', '<p>my *star* heres</p>'],
  ['a letter typed and deleted after a bold link with a star in its address', '**[5*](https://x.example/a*b)*one***', ['one'], ['x', 'Backspace'], '**[5\\*](https://x.example/a%2Ab)*one***', '<p><strong><a href="https://x.example/a%2Ab">5*</a><em>one</em></strong></p>'],
  ['backspace between a bold link with a star in its address and italic words', '**[five](https://x.example/a*b)** *one*', ['one', 0], ['Backspace'], '**[five](https://x.example/a%2Ab)***one*', '<p><strong><a href="https://x.example/a%2Ab">five</a></strong><em>one</em></p>'],
  ['a letter typed after a link that reads right', '**[five](https://x.example/a*b)** and *one*', ['and'], ['s'], '**[five](https://x.example/a*b)** ands *one*', '<p><strong><a href="https://x.example/a*b">five</a></strong> ands <em>one</em></p>'],
  ['a letter typed after stars that read right', '5 euro * and 6 *', ['euro'], ['s'], '5 euros * and 6 *', '<p>5 euros * and 6 *</p>']
])
  CASES.push([
    `${what} in ${JSON.stringify(md)} leaves the star a star`,
    async (browser, user) => {
      const page = await edit(browser, user, false, md, async (box) => {
        await box.caret(...at);
        await presses(box.page, ...keys);
        return want;
      });
      expect(page === html, `the page has ${page}`);
    }
  ]);

const SLASHES = '¯\\_(ツ)_/¯ C:\\_old _/\\_ \\m/';
const SLASHES_MD = '¯\\\\\\_(ツ)\\_/¯ C:\\\\\\_old \\_/\\\\\\_ \\m/';
const pasteWords = (page, text) =>
  page.evaluate(
    ([where, words]) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', words);
      document.querySelector(where).dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    },
    [INK, text]
  );
const LATIN = ['a', 'an', 'and'];
const pickLetter = (page, words) =>
  page.locator(INK).evaluate((el, line) => {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (walk.nextNode() && !walk.currentNode.data.includes(line));
    const end = walk.currentNode.data.indexOf(line) + line.length;
    getSelection().setBaseAndExtent(walk.currentNode, end - 1, walk.currentNode, end);
  }, words);
const wrote = (steps) => async (page) => commit(await compose(page, steps), steps.at(-1));
const pasted = (words) => (page) => pasteWords(page, words);
if (ENGINE === 'chromium')
  for (const [what, md, at, before, letter, over, last] of [
    ['日本 composed over a typed n', 'tea moon', 'moon', [' ', 'n'], 'moon n', wrote(JAPANESE), 'tea moon 日本'],
    ['日本 composed over a typed k', 'tea moon', 'moon', [' ', 'k'], 'moon k', wrote(JAPANESE), 'tea moon 日本'],
    ['한 composed over a typed ㅎ', 'tea moon', 'moon', [' ', 'ㅎ'], 'moon ㅎ', wrote(KOREAN), 'tea moon 한'],
    ['and composed over a typed a', 'tea moon', 'moon', [' ', 'a'], 'moon a', wrote(LATIN), 'tea moon and'],
    ['and composed over a large a', '{lg|tea moon}', 'moon', [' ', 'a'], 'moon a', wrote(LATIN), '{lg|tea moon and}'],
    ['茶 composed over c after typed letters', 'vitamin c today', 'today', [' ', 'o', 'k'], 'vitamin c', wrote(['c', 'ch', 'cha', '茶']), 'vitamin 茶 today ok'],
    ['日本 composed over n after a paste of two lines', 'tea n moon', 'moon', [pasted('\naa\nbb')], 'tea n', wrote(JAPANESE), 'tea 日本 moon\n\naa\n\nbb'],
    ['日本 composed over n after two backspaces', 'tea n moon', 'moon', ['Backspace', 'Backspace'], 'tea n', wrote(JAPANESE), 'tea 日本 mo'],
    ['日本 composed over n as the first edit', 'tea n moon', 'moon', [], 'tea n', wrote(JAPANESE), 'tea 日本 moon'],
    ['日本 pasted over n after 日本 was composed', 'tea n moon', 'moon', [wrote(JAPANESE)], 'tea n', pasted('日本'), 'tea 日本 moon日本'],
    ['日本 pasted over n where 日本 was composed and deleted', 'tea moon', 'moon', [' ', wrote(JAPANESE), 'Backspace', 'Backspace', 'n'], 'moon n', pasted('日本'), 'tea moon 日本'],
    ['日本 pasted over n where 日本 was composed and undone', 'tea n moon', 'moon', ['!', (page) => pickLetter(page, 'tea n'), wrote(JAPANESE), UNDO], 'tea n', pasted('日本'), 'tea 日本 moon!']
  ])
    CASES.push([
      `undo of ${what} takes one step`,
      async (browser, user) =>
        void (await edit(browser, user, false, md, async ({ page, caret }) => {
          const seen = [plain(await wordsIn(page))];
          const act = async (step) => {
            if (step.length === 1 && typeof step === 'string') await page.keyboard.type(step);
            else if (typeof step === 'string') await page.keyboard.press(step);
            else await step(page);
            await page.waitForTimeout(60);
            return plain(await wordsIn(page));
          };
          await caret(at);
          for (const step of before) seen.push(await act(step));
          const kept = seen.at(-1);
          await pickLetter(page, letter);
          const done = await act(over);
          expect(done !== kept, `nothing was written over ${letter}`);
          for (let time = 0; time < 2; time += 1) {
            const undone = await act(UNDO);
            expect(undone === kept, `one undo shows ${undone}, not ${kept}`);
            const further = await act(UNDO);
            expect(seen.includes(further) && (seen[0] === kept || further !== kept), `the undo after it shows ${further}`);
            for (let i = 0; i < before.length && plain(await wordsIn(page)) !== kept; i += 1) await act(REDO);
            const again = await act(REDO);
            expect(again === done, `redo shows ${again}, not ${done}`);
          }
          return last;
        }))
    ]);
const TWO_LINES = 'summer days / winter nights';
for (const [look, line] of [
  ['plain', 'winter nights'],
  ['large', '{lg|winter nights}'],
  ['small', '{sm|winter nights}'],
  ['large bold', '{lg|**winter nights**}'],
  ['bold', '**winter nights**'],
  ['italic', '*winter nights*'],
  ['linked', `[winter nights]${LINK}`]
])
  for (const [how, word] of ENGINE === 'chromium' ? [['composed', wrote(JAPANESE)], ['pasted', pasted('日本')]] : [['pasted', pasted('日本')]])
    CASES.push([
      `enter over a picked break before a ${look} line, a letter and a word ${how}: every undo and redo shows two lines`,
      async (browser, user) => {
        const md = lines('summer days', line);
        await edit(browser, user, false, md, async ({ page, caret }) => {
          const seen = [];
          const look = async (what, wants) => {
            await page.waitForTimeout(60);
            const now = await linesIn(page);
            expect(wants.includes(now), `${what} shows ${now}`);
            seen.push(now);
          };
          await caret('days');
          await presses(page, 'Shift+ArrowRight', 'Enter');
          await look('enter', [TWO_LINES]);
          await page.keyboard.type('k');
          await look('the letter', ['summer days / kwinter nights']);
          await word(page);
          await look('the word', ['summer days / k日本winter nights']);
          const steps = [TWO_LINES, 'summer days / kwinter nights', 'summer days / k日本winter nights'];
          for (const key of [UNDO, UNDO, REDO, REDO, REDO, UNDO, UNDO, UNDO]) {
            await page.keyboard.press(key);
            await look(key === UNDO ? 'undo' : 'redo', steps);
          }
          expect(seen.at(-1) === TWO_LINES, `the last undo shows ${seen.at(-1)}`);
          return md;
        });
      }
    ]);
if (ENGINE === 'chromium')
  for (const [look, line] of [
    ['plain', (words) => words],
    ['large', (words) => `{lg|${words}}`],
    ['bold', (words) => `**${words}**`],
    ['italic', (words) => `*${words}*`]
  ])
    CASES.push([
      `a word composed after shift and enter at the start of a ${look} line, undo, redo, undo and a letter take nothing`,
      async (browser, user) => {
        await edit(browser, user, false, lines('summer days', line('winter nights')), async ({ page, caret }) => {
          await caret('winter', 0);
          await presses(page, 'Shift+Enter');
          await wrote(JAPANESE)(page);
          await presses(page, UNDO, REDO, UNDO);
          expect((await selected(page)) === '', `the undo picks ${await selected(page)}`);
          await page.keyboard.type('Q');
          expect((await linesIn(page)) === 'summer days / Qwinter nights', `the box shows ${await linesIn(page)}`);
          return lines('summer days', line('Qwinter nights'));
        });
      }
    ]);
for (const [what, md, act, box, want, html] of [
  ...(ENGINE === 'chromium'
    ? [
        ['_ok_ typed and taken back once', 'see', [' _ok_', UNDO], 'see _ok_', 'see \\_ok\\_', '<p>see _ok_</p>'],
        ['~~ok~~ typed and taken back once', 'see', [' ~~ok~~', UNDO], 'see ~~ok~~', 'see \\~\\~ok~~', '<p>see ~~ok~~</p>']
      ]
    : []),
  ['__init__ typed', 'see', [' __init__ here'], 'see __init__ here', 'see \\_\\_init__ here', '<p>see __init__ here</p>'],
  ['pasted words between signs', 'see', [{ paste: ' _ok_ ~~no~~ *it* **bo** end' }], 'see _ok_ ~~no~~ *it* **bo** end', 'see \\_ok\\_ \\~\\~no\\~\\~ \\*it\\* \\*\\*bo\\*\\* end', '<p>see _ok_ ~~no~~ *it* **bo** end</p>'],
  ['a letter typed after underscores kept with a backslash', 'a \\_b\\_ see', ['s'], 'a _b_ sees', 'a \\_b\\_ sees', '<p>a _b_ sees</p>'],
  ...['hello see', '**hello see**', '- hello see', '# hello see'].map((text) => {
    const [, sign] = /^(\W*)/.exec(text);
    const bold = sign === '**' || sign === '# ';
    const [open, close] = bold ? ['<p><strong>', '</strong></p>'] : sign ? ['<ul><li>', '</li></ul>'] : ['<p>', '</p>'];
    const [head, tail] = bold ? ['**', '**'] : [sign, ''];
    return [`a shrug and a path pasted in ${text}`, text, [{ paste: ` ${SLASHES}` }], `hello see ${SLASHES}`, `${head}hello see ${SLASHES_MD}${tail}`, `${open}hello see ${SLASHES}${close}`];
  }),
  ['a letter typed after a shrug that is stored right', '¯\\\\\\_(ツ)_/¯ see', ['s'], '¯\\_(ツ)_/¯ sees', '¯\\\\\\_(ツ)_/¯ sees', '<p>¯\\_(ツ)_/¯ sees</p>'],
  ['a face, a path and brackets typed', 'see', [' \\(^o^)/ C:\\-new\\_old \\[x\\] a\\-b \\o/'], 'see \\(^o^)/ C:\\-new\\_old \\[x\\] a\\-b \\o/', 'see \\\\(^o^)/ C:\\\\-new\\\\_old \\\\[x\\\\] a\\\\-b \\o/', '<p>see \\(^o^)/ C:\\-new\\_old \\[x\\] a\\-b \\o/</p>'],
  ['a shrug typed', 'see', [' ¯\\_(ツ)_/¯'], 'see ¯\\(ツ)/¯', 'see ¯\\\\*(ツ)*/¯', '<p>see ¯\\<em>(ツ)</em>/¯</p>'],
  ...[
    ['words and a number in brackets', ' Verse one, [Chorus](x2), verse two'],
    ['code with brackets', ' use arr[0](x) here'],
    ['a footnote', ' a fact [1](note) end'],
    ['a link to a script', ' [bad](JavaScript:alert(1)) end', '\\'],
    ['a link to data', ' [bad](data:text/html,a) end', '\\'],
    ['a sad face before a link', ' sad :[ see [my page](https://x.example/ab) today', '\\', '<a href="https://x.example/ab">my page</a>']
  ].flatMap(([what, words, slash = '', link = '']) => {
    const md = `see${words.replace('[', `${slash}[`)}`;
    const html = `<p>see${link ? words.replace(/\[my.*\)/, link) : words}</p>`;
    const [box, later] = link ? [`see${words}`, `see${words.replace(/\[(my page)\].*\)/, '$1')}`] : [`see${words}`, `see${words}`];
    return [
      [`${what} typed`, 'see', [words], box, md, html],
      [`a letter typed beside ${what} kept from before`, md, ['s'], later.replace('see', 'sees'), md.replace('see', 'sees'), html.replace('see', 'sees')]
    ];
  }),
  ['a link typed', 'see', [' [my page](https://x.example/ab) now'], 'see [my page](https://x.example/ab) now', 'see [my page](https://x.example/ab) now', '<p>see <a href="https://x.example/ab">my page</a> now</p>'],
  ...[
    ['struck', '~~', 's', 'Shift+x', 'a~~b', 'a%7E%7Eb', 'a\\~\\~b'],
    ['italic', '*', 'em', 'i', 'a*b', 'a%2Ab', 'a\\*b'],
    ['bold', '**', 'strong', 'b', 'a**b', 'a%2A%2Ab', 'a\\*\\*b']
  ].flatMap(([look, mark, tag, key, end, coded, plainEnd]) => {
    const site = 'https://x.example/';
    const all = ['ControlOrMeta+a', `ControlOrMeta+${key}`];
    const code = ` [my page](${site}${end}) now`;
    const bare = ` ${site}${end} now`;
    const page = (words) => `<p><${tag}>see <a href="${site}${coded}">${words}</a> now</${tag}></p>`;
    const linked = [`see${code}`, `${mark}see [my page](${site}${coded}) now${mark}`, page('my page')];
    const plainly = [`see${bare}`, `${mark}see [${site}${plainEnd}](${site}${coded}) now${mark}`, page(site + end)];
    return [
      [`a link typed and made ${look} before the box closed`, 'see', [code, ...all], ...linked],
      [`a link pasted and made ${look} before the box closed`, 'see', [{ paste: code }, ...all], ...linked],
      [`a link pasted in ${look} words`, `${mark}see${mark}`, [{ paste: code }], ...linked],
      [`a web address typed and made ${look} before the box closed`, 'see', [bare, ...all], ...plainly],
      [`a web address pasted in ${look} words`, `${mark}see${mark}`, [{ paste: bare }], ...plainly]
    ];
  }),
  ...[
    ['brackets', 'see [a] here', 'see [a\\] here'],
    ['only brackets', '[a]', '[a\\]'],
    ['a lone closing bracket', 'see ] here', 'see \\] here'],
    ['a backslash at the end', 'C:\\dir\\', 'C:\\dir\\\\'],
    ['stars, tildes and underscores', '*a* ~~b~~ [_c_]', '\\*a\\* \\~\\~b\\~\\~ [\\_c\\_\\]']
  ].flatMap(([what, words, saved]) => {
    const to = '(https://x.example/ab)';
    const md = `see [${saved}]${to} now`;
    const html = `<p>see <a href="https://x.example/ab">${words}</a> now</p>`;
    return [
      [`a link pasted with ${what} in its words`, 'see', [{ paste: ` [${words}]${to} now` }], `see [${words}]${to} now`, md, html],
      [`a letter typed beside a link with ${what} in its words`, md, ['s'], `sees ${words} now`, md.replace('see', 'sees'), html.replace('see', 'sees')]
    ];
  }),
  ...[
    ['bold', '**', 'strong', 'b'],
    ['struck', '~~', 's', 'Shift+x'],
    ['italic', '*', 'em', 'i']
  ].map(([look, mark, tag, key]) => {
    const site = 'https://x.example/ab';
    return [`a word made ${look} right behind an address and an address in brackets`, 'see', [` ${site}](${site})`, `ControlOrMeta+${key}`, 'word'], `see ${site}](${site})word`, `see ${site}](${site})${mark}word${mark}`, `<p>see <a href="${site}">${site}</a>](<a href="${site}">${site}</a>)<${tag}>word</${tag}></p>`];
  }),
  ['a link typed with brackets in its words', 'see', [' [see [a] here](https://x.example/ab) now'], 'see [see [a] here](https://x.example/ab) now', 'see [see [a\\] here](https://x.example/ab) now', '<p>see <a href="https://x.example/ab">see [a] here</a> now</p>'],
  ...['see https://x.example/ab\\ now', 'see [https://x.example/ab\\\\](https://x.example/ab/) now'].map((md, i) => [`a letter typed beside a web address that ends in a backslash, save ${i + 2}`, md, ['s'], 'sees https://x.example/ab\\ now', 'sees https://x.example/ab\\ now', '<p>sees <a href="https://x.example/ab/">https://x.example/ab\\</a> now</p>']),
  ['a file name typed', 'see', [' my_file_name here'], 'see my_file_name here', 'see my_file_name here', '<p>see my_file_name here</p>'],
  ['_ok_ typed and kept', 'see', [' _ok_'], 'see ok', 'see *ok*', '<p>see <em>ok</em></p>']
])
  CASES.push([
    `${what} is on the page as in the box`,
    async (browser, user) => {
      const page = await edit(browser, user, false, md, async ({ page, caret }) => {
        await caret('see');
        for (const step of act) {
          if (String(step).startsWith('ControlOrMeta+')) await presses(page, step);
          else if (step.paste) await pasteWords(page, step.paste);
          else await page.keyboard.type(step, { delay: 25 });
        }
        const seen = (await page.locator(INK).innerText()).replace(/[\u200b\n]/g, '').replace(/\u00a0/g, ' ');
        expect(seen === box, `the box shows ${JSON.stringify(seen)}`);
        return want;
      });
      expect(page === html, `the page has ${page}`);
    }
  ]);

const SONGS = 'https://x.example/songs';
for (const phone of [false, true])
  for (const [look, key, open, close, mark, end] of [
    ['bold', 'ControlOrMeta+b', '<strong>', '</strong>', '**', '**'],
    ['bigger', 'ControlOrMeta+Shift+Period', '<span data-size="lg">', '</span>', '{lg|', '}']
  ])
    for (const [text, behind] of [
      [SONGS, ''],
      [`${SONGS}/new end`, '/new']
    ])
      CASES.push([
        `${phone ? 'phone' : 'desktop'}: songs made ${look} in a fresh ${text} stays in the link`,
        async (browser, user) => {
          const site = 'https://x.example/';
          const rest = text.slice(SONGS.length + behind.length);
          const page = await edit(browser, user, phone, 'see', async (box) => {
            await box.caret('see');
            await box.page.keyboard.type(` ${text}`, { delay: 25 });
            await box.caret('songs');
            await presses(box.page, ...Array(5).fill('Shift+ArrowLeft'), key);
            return `see [${site}${mark}songs${end}${behind}](${SONGS}${behind})${rest}`;
          });
          expect(page === `<p>see <a href="${SONGS}${behind}">${site}${open}songs${close}${behind}</a>${rest}</p>`, `the page has ${page}`);
        }
      ]);
for (const phone of [false, true])
  CASES.push([
    `${phone ? 'phone' : 'desktop'}: an address typed directly in front of a link stays beside it`,
    async (browser, user) => {
      const typed = 'https://y.example/b';
      const page = await edit(browser, user, phone, `see [my page](${SONGS}) now`, async (box) => {
        await box.caret('see ');
        await box.page.keyboard.type(typed, { delay: 25 });
        return `see [${typed}](${typed})[my page](${SONGS}) now`;
      });
      expect(page === `<p>see <a href="${typed}">${typed}</a><a href="${SONGS}">my page</a> now</p>`, `the page has ${page}`);
    }
  ]);
const pickBack = (count) => Array(count).fill('Shift+ArrowLeft');
const linkTo = (address, words = address) => `<a href="${address}">${words}</a>`;
for (const phone of [false, true])
  for (const [what, md, at, steps, want, html] of [
    ['its last word typed over', `see ${SONGS} now`, 'songs', [...pickBack(5), { type: 'music' }], 'see https://x.example/music now', `<p>see ${linkTo('https://x.example/music')} now</p>`],
    ['a word pasted over its last word', `see ${SONGS} now`, 'songs', [...pickBack(5), { paste: 'music' }], 'see https://x.example/music now', `<p>see ${linkTo('https://x.example/music')} now</p>`],
    ['two backspaces at its end', `see ${SONGS} now`, 'songs', ['Backspace', 'Backspace'], 'see https://x.example/son now', `<p>see ${linkTo('https://x.example/son')} now</p>`],
    ['more typed behind it', `see ${SONGS} now`, 'songs', [{ type: '/new' }], `see ${SONGS}/new now`, `<p>see ${linkTo(`${SONGS}/new`)} now</p>`],
    ['more typed behind it at the line end', SONGS, 'songs', ['End', { type: '/new' }], `${SONGS}/new`, `<p>${linkTo(`${SONGS}/new`)}</p>`],
    ['another address typed over it', `see ${SONGS} now`, 'songs', [...pickBack(SONGS.length), { type: 'https://y.example/other' }], 'see https://y.example/other now', `<p>see ${linkTo('https://y.example/other')} now</p>`],
    ['words typed over it', `see ${SONGS} now`, 'songs', [...pickBack(SONGS.length), { type: 'my page' }], 'see my page now', '<p>see my page now</p>'],
    ['a letter typed inside it', `see ${SONGS} now`, 'https://x', [{ type: 'y' }], 'see https://xy.example/songs now', `<p>see ${linkTo('https://xy.example/songs')} now</p>`],
    ['enter inside it and backspace', `see ${SONGS} now`, '/so', ['Enter', 'Backspace', { type: 'a' }], 'see https://x.example/soangs now', `<p>see ${linkTo('https://x.example/soangs')} now</p>`],
    ['its last word cut, undone and redone', `see ${SONGS} now`, 'songs', [...pickBack(5), 'ControlOrMeta+x', 'ControlOrMeta+z', 'ControlOrMeta+Shift+z'], 'see https://x.example/ now', `<p>see ${linkTo('https://x.example/')} now</p>`],
    ['a bold one with more typed behind it', `**see ${SONGS}**`, 'songs', [{ type: '/new' }], `**see ${SONGS}/new**`, `<p><strong>see ${linkTo(`${SONGS}/new`)}</strong></p>`],
    ['a word typed beside a link that says another address', `see [https://y.example/](${SONGS}) now`, 'now', [{ type: 'here' }], `see [https://y.example/](${SONGS}) nowhere`, `<p>see ${linkTo(SONGS, 'https://y.example/')} nowhere</p>`]
  ])
    CASES.push([
      `${phone ? 'phone' : 'desktop'}: a saved address, ${what}, leads where it says`,
      async (browser, user) => {
        const page = await edit(browser, user, phone, md, async (box) => {
          await box.caret(at);
          for (const step of steps) {
            if (step.paste) await pasteWords(box.page, step.paste);
            else if (step.type) await box.page.keyboard.type(step.type, { delay: 25 });
            else await box.page.keyboard.press(step);
          }
          return want;
        });
        expect(page === html, `the page has ${page}`);
      }
    ]);
CASES.push([
  'a saved address copied and cut carries a plain address, and then leads where it says',
  async (browser, user) => {
    const page = await edit(browser, user, false, `see ${SONGS} now`, async ({ page, caret }) => {
      for (const key of ['c', 'x']) {
        await caret('see');
        await presses(page, 'ControlOrMeta+a', `ControlOrMeta+${key}`);
        await page.locator(INK).evaluate((el) => el.addEventListener('paste', (e) => (el.dataset.copied = e.clipboardData.getData('text/html')), { capture: true, once: true }));
        await presses(page, 'ControlOrMeta+v', 'ControlOrMeta+z', ...(key === 'x' ? ['ControlOrMeta+z'] : []));
        const copied = await page.locator(INK).evaluate((el) => el.dataset.copied);
        expect(copied.includes(`href="${SONGS}"`), `copied ${copied}`);
      }
      await caret('songs');
      await page.keyboard.type('/new');
      return `see ${SONGS}/new now`;
    });
    expect(page === `<p>see ${linkTo(`${SONGS}/new`)} now</p>`, `the page has ${page}`);
  }
]);
if (ENGINE === 'chromium')
  CASES.push([
    'a saved address, its last word composed over, leads where it says',
    async (browser, user) => {
      const page = await edit(browser, user, false, `see ${SONGS} now`, async (box) => {
        await box.caret('songs');
        await presses(box.page, ...pickBack(5));
        await commit(await compose(box.page, ['m', 'mu', 'mus', 'music']), 'music');
        return 'see https://x.example/music now';
      });
      expect(page === `<p>see ${linkTo('https://x.example/music')} now</p>`, `the page has ${page}`);
    }
  ]);

for (const phone of [false, true])
  for (const [md, at, keys, want, html] of [
    ['**summer sale**', 'sale', ' **now**', '**summer sale now**', '<p><strong>summer sale now</strong></p>'],
    ['**summer sale**', 'summer', ' **big**', '**summer big sale**', '<p><strong>summer big sale</strong></p>'],
    ['*summer sale*', 'sale', ' *now*', '*summer sale now*', '<p><em>summer sale now</em></p>'],
    ['*summer sale*', 'summer', ' *big*', '*summer big sale*', '<p><em>summer big sale</em></p>'],
    ['~~summer sale~~', 'sale', ' ~~now~~', '~~summer sale now~~', '<p><s>summer sale now</s></p>'],
    ['~~summer sale~~', 'summer', ' ~~big~~', '~~summer big sale~~', '<p><s>summer big sale</s></p>'],
    ['# summer sale', 'sale', ' **now**', '**summer sale now**', '<p><strong>summer sale now</strong></p>'],
    ['# summer sale', 'summer', ' **big**', '**summer big sale**', '<p><strong>summer big sale</strong></p>'],
    ['# My **best** friends', 'best', ' **old**', '# My **best old** friends', '<h2>My <strong>best old</strong> friends</h2>'],
    ['{lg|**summer sale**}', 'summer', ' **big** red', '{lg|**summer big red sale**}', '<p><span data-size="lg"><strong>summer big red sale</strong></span></p>'],
    ['**summer sale**', 'summer', ' *big*', '**summer *big* sale**', '<p><strong>summer <em>big</em> sale</strong></p>'],
    ['*summer sale*', 'summer', ' **big**', '*summer **big** sale*', '<p><em>summer <strong>big</strong> sale</em></p>']
  ])
    CASES.push([
      `${phone ? 'phone' : 'desktop'}: ${keys} typed after ${at} in ${md} shows no signs`,
      async (browser, user) => {
        const page = await edit(browser, user, phone, md, async (box) => {
          await box.caret(at);
          await box.page.keyboard.type(keys);
          return want;
        });
        expect(page === html, `the page has ${page}`);
      }
    ]);

for (const phone of [false, true])
  for (const [look, mark, open, close, ...keys] of [
    ['bold', '**', '<strong>', '</strong>', 'b'],
    ['italic', '*', '<em>', '</em>', 'i'],
    ['bold and italic', '***', '<strong><em>', '</em></strong>', 'b', 'i']
  ])
    CASES.push([
      `${phone ? 'phone' : 'desktop'}: a word made ${look} right behind an address in round brackets shows no signs`,
      async (browser, user) => {
        const site = 'https://x.example/ab';
        const page = await edit(browser, user, phone, 'see', async (box) => {
          await box.caret('see');
          await box.page.keyboard.type(` (${site})`, { delay: 25 });
          await presses(box.page, ...keys.map((key) => `ControlOrMeta+${key}`));
          await box.page.keyboard.type('word', { delay: 25 });
          return `see (${site})${mark}word${mark}`;
        });
        expect(page === `<p>see (<a href="${site}">${site}</a>)${open}word${close}</p>`, `the page has ${page}`);
      }
    ]);

for (const phone of [false, true])
  for (const [sign, tag, mark, key, picked, md, around = '', open = md[0] === '-' ? '<ul><li>' : '<p>', close = md[0] === '-' ? '</li></ul>' : '</p>'] of [
    ['.', 'strong', '**', 'b', true, 'see'],
    [',', 'em', '*', 'i', true, 'see'],
    ['!', 's', '~~', 'Shift+x', true, 'see'],
    ['.', 'strong', '**', 'b', false, 'see'],
    ['?', 'em', '*', 'i', false, 'see'],
    [':', 's', '~~', 'Shift+x', false, 'see'],
    [';', 'strong', '**', 'b', true, '- see'],
    [')', 'em', '*', 'i', false, '- see'],
    ['.', 'em', '*', 'i', true, '# see', '**', '<p><strong>', '</strong></p>']
  ])
    CASES.push([
      `${phone ? 'phone' : 'desktop'}: the ${sign} between an address and a word ${picked ? 'picked and then' : 'typed'} ${tag} after ${md} is not in the link`,
      async (browser, user) => {
        const site = 'https://x.example/ab';
        const page = await edit(browser, user, phone, md, async ({ page, caret }) => {
          await caret('see');
          await page.keyboard.type(` ${site}${sign}${picked ? 'Next' : ''}`, { delay: 25 });
          if (picked) await presses(page, ...Array(4).fill('Shift+ArrowLeft'));
          await presses(page, `ControlOrMeta+${key}`);
          if (picked) await presses(page, 'ArrowRight');
          else {
            await page.keyboard.type('Next', { delay: 25 });
            await presses(page, `ControlOrMeta+${key}`);
            await page.keyboard.type(' end', { delay: 25 });
          }
          return `${around ? `${around}see` : md} [${site}](${site})${sign}${mark}Next${mark}${picked ? '' : ' end'}${around}`;
        });
        expect(page === `${open}see <a href="${site}">${site}</a>${sign}<${tag}>Next</${tag}>${picked ? '' : ' end'}${close}`, `the page has ${page}`);
      }
    ]);

for (const phone of [false, true])
  for (const [md, mark, end, open, close, site, behind] of [
    ['see', '', '', '<p>', '</p>', 'https://x.example/ab', 'word'],
    ['see', '', '', '<p>', '</p>', 'https://x.example/Mercury_(planet)', ',now'],
    ['# see', '**', '**', '<p><strong>', '</strong></p>', 'https://x.example/ab', 'word'],
    ['- see', '- ', '', '<ul><li>', '</li></ul>', 'https://x.example/ab', 'word']
  ])
    CASES.push([
      `${phone ? 'phone' : 'desktop'}: the last bracket of (${site})${behind} typed after ${md} is not in the link`,
      async (browser, user) => {
        const page = await edit(browser, user, phone, md, async (box) => {
          await box.caret('see');
          await box.page.keyboard.type(` (${site})${behind}`, { delay: 25 });
          return `${mark}see (${site})${behind}${end}`;
        });
        expect(page === `${open}see (<a href="${site}">${site}</a>)${behind}${close}`, `the page has ${page}`);
      }
    ]);

for (const phone of [false, true])
  for (const [md, mark, end, open, close, before, site, behind] of [
    ['see', '', '', '<p>', '</p>', '“', 'https://x.example/ab', '” end'],
    ['see', '', '', '<p>', '</p>', '[', 'https://x.example/a[1]', '] end'],
    ['# see', '**', '**', '<p><strong>', '</strong></p>', '«', 'https://x.example/ab', '»'],
    ['- see', '- ', '', '<ul><li>', '</li></ul>', '{', 'https://x.example/ab', '} end'],
    ['see', '', '', '<p>', '</p>', '', 'https://x.example/ab', '，end']
  ])
    CASES.push([
      `${phone ? 'phone' : 'desktop'}: the closing sign of ${before}${site}${behind} typed after ${md} is not in the link`,
      async (browser, user) => {
        const page = await edit(browser, user, phone, md, async (box) => {
          await box.caret('see');
          await box.page.keyboard.type(` ${before}${site}${behind}`, { delay: 25 });
          return `${mark}see ${before}${site}${behind}${end}`;
        });
        expect(page === `${open}see ${before}<a href="${site}">${site}</a>${behind}${close}`, `the page has ${page}`);
      }
    ]);

const UNDONE = ENGINE === 'chromium' ? [UNDO, 'ArrowRight'] : [UNDO];
const FIXED = ['Backspace', 'q', 'Space', 'Backspace', ...UNDONE];
const shownIn = (page, field) =>
  page.locator(`#about-modal-ink-b0-${field}`).evaluate((el) => {
    const rows = [...el.querySelectorAll('p,li,blockquote')].map((row) => row.textContent);
    return (rows.length ? rows : [el.textContent]).map((row) => row.replace(/\u200b/g, '').replace(/\u00a0/g, ' '));
  });
const pasteInto = (page, field, words) =>
  page.locator(`#about-modal-ink-b0-${field}`).evaluate((el, text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', text);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }, words);
const AFTER_UNDO = [
  ['a letter', (page) => page.keyboard.type('x'), (row) => [`${row}x`]],
  ['a pasted word', (page, field) => pasteInto(page, field, 'xy'), (row) => [`${row}xy`]],
  ['enter and a letter', (page) => presses(page, 'Enter', 'x'), (row) => [row, 'x']],
  ['backspace', (page) => presses(page, 'Backspace'), (row) => [row.slice(0, -1)]],
  ['a letter over a pick made backwards', (page) => presses(page, 'Shift+ArrowLeft', 'Shift+ArrowLeft', 'x'), (row) => [`${row.slice(0, -2)}x`]],
  ['redo, undo and a letter', (page) => presses(page, REDO, ...UNDONE).then(() => page.keyboard.type('x')), (row) => [`${row}x`]]
];
const PLAIN = (rows) => rows.join('\n\n');
for (const [field, md, last, write] of [
  ['md', 'one\n\ntwo six', 'six', PLAIN],
  ['md', 'two six', 'six', PLAIN],
  ['md', 'one\n\n**two six**', 'six', ([one, ...rows]) => [one, ...rows.map((row) => `**${row}**`)].join('\n\n')],
  ['md', '{xl|one}\n\n{lg|two six}', 'six', ([one, ...rows]) => [`{xl|${one}}`, ...rows.map((row) => `{lg|${row}}`)].join('\n\n')],
  ['md', '- one\n- two six', 'six', (rows) => rows.map((row) => `- ${row}`).join('\n')],
  ['md', '> two six', 'six', (rows) => rows.map((row) => `> ${row}`).join('\n\n')],
  ['title', 'two six', 'six', PLAIN],
  ['sub', 'two six', 'six', PLAIN]
])
  for (const [what, act, then] of AFTER_UNDO) {
    if (field !== 'md' && what.startsWith('enter')) continue;
    CASES.push([
      `a letter fixed at the end of a line, undo and ${what} keep the line in ${field} ${JSON.stringify(md)}`,
      async (browser, user) =>
        void (await edit(
          browser,
          user,
          false,
          md,
          async ({ page, caret }) => {
            const errors = [];
            page.on('pageerror', (err) => errors.push(err.message));
            await caret(last);
            await presses(page, ...FIXED);
            const was = await shownIn(page, field);
            expect(was.at(-1).startsWith('two si'), `the undo leaves ${JSON.stringify(was)}`);
            await act(page, field);
            const now = await shownIn(page, field);
            const want = [...was.slice(0, -1), ...then(was.at(-1))];
            expect(`${now}` === `${want}`, `the box shows ${JSON.stringify(now)}, not ${JSON.stringify(want)}`);
            expect(errors.length === 0, `the page throws ${errors[0]}`);
            return write(now.map((row) => row.trimEnd()));
          },
          field
        ))
    ]);
  }

const SALE = `[summer sale prices]${LINK} here`;
const SHOP = (words) => `<a href="https://x.example/a">${words}</a>`;
for (const phone of [false, true])
  for (const [what, md, at, keys, want, html] of [
    ['a pick over the break and the first link word', `see our page\n\n${SALE}`, ['page'], [...Array(7).fill('Shift+ArrowRight'), 'Backspace'], `see our page [sale prices]${LINK} here`, `<p>see our page ${SHOP('sale prices')} here</p>`],
    ['the first link word deleted and the line joined', `see our page\n\n${SALE}`, ['summer', 0], [...Array(6).fill('Shift+ArrowRight'), 'Backspace', 'Backspace'], `see our page [sale prices]${LINK} here`, `<p>see our page ${SHOP('sale prices')} here</p>`],
    ['a pick of the space before a link and its first word', `we like ${SALE}`, ['we like'], [...Array(7).fill('Shift+ArrowRight'), 'Backspace'], `we like [sale prices]${LINK} here`, `<p>we like ${SHOP('sale prices')} here</p>`],
    ['a pick of the last link word and the space behind it', `we like ${SALE}`, ['prices', 0], [...Array(7).fill('Shift+ArrowRight'), 'Backspace'], `we like [summer sale]${LINK} here`, `<p>we like ${SHOP('summer sale')} here</p>`],
    ['a pick of the first link word alone', `we like ${SALE}`, ['summer', 0], [...Array(6).fill('Shift+ArrowRight'), 'Backspace'], `we like [sale prices]${LINK} here`, `<p>we like ${SHOP('sale prices')} here</p>`],
    [
      'bold taken off a large word and a link word beside it',
      `**{lg|summer} [the shop now]${LINK}** end`,
      ['summer', 0],
      [...Array(6).fill('Shift+ArrowRight'), 'ControlOrMeta+b', ...Array(5).fill('ArrowRight'), ...Array(5).fill('Shift+ArrowRight'), 'ControlOrMeta+b'],
      `{lg|summer} **[the]${LINK}** [shop]${LINK} **[now]${LINK}** end`,
      `<p><span data-size="lg">summer</span> <strong>${SHOP('the')}</strong> ${SHOP('shop')} <strong>${SHOP('now')}</strong> end</p>`
    ]
  ])
    CASES.push([
      `${phone ? 'phone' : 'desktop'}: ${what} leaves one space at the link`,
      async (browser, user) => {
        const page = await edit(browser, user, phone, md, async (box) => {
          await box.caret(...at);
          await presses(box.page, ...keys);
          return want;
        });
        expect(page === html, `the page has ${page}`);
      }
    ]);

const PASTE = { paste: 'pp', 'paste two lines': 'a\nb' };
const pickedAway = async (page, keys) => {
  for (const key of keys) {
    if (key === 'compose') await wrote(JAPANESE)(page);
    else if (PASTE[key]) await pasteWords(page, PASTE[key]);
    else await page.keyboard.press(key);
  }
};
const BREAK_BACK = 'Shift+ArrowLeft';
const TAKEN = [
  [[BREAK_BACK, 'Backspace']],
  [['k', BREAK_BACK, BREAK_BACK, 'Backspace']],
  [['k', 'Backspace', BREAK_BACK, 'Backspace']],
  [[BREAK_BACK, 'x'], 'x'],
  [[BREAK_BACK, 'paste'], 'pp'],
  [[BREAK_BACK, 'Backspace', UNDO, REDO]],
  [['ArrowLeft', 'Shift+ArrowRight', 'Delete']],
  [[BREAK_BACK, 'ControlOrMeta+x']],
  [['k', 'Backspace', BREAK_BACK, 'x'], 'x'],
  [['k', BREAK_BACK, BREAK_BACK, 'paste'], 'pp'],
  [['Enter', BREAK_BACK, BREAK_BACK, 'Backspace']],
  [['Enter', BREAK_BACK, 'Backspace', BREAK_BACK, 'Backspace']],
  [['Enter', 'k', BREAK_BACK, BREAK_BACK, 'Backspace', 'Backspace']],
  [[BREAK_BACK, 'Enter', BREAK_BACK, 'Backspace']],
  [[...APART, BREAK_BACK, 'Backspace', UNDO, 'Backspace']],
  [[BREAK_BACK, 'x', UNDO, REDO], 'x'],
  ...(ENGINE === 'chromium'
    ? [
        [[WORD_BACK]],
        [['k', WORD_BACK, 'k', 'Backspace', WORD_BACK]],
        [[BREAK_BACK, 'compose'], '日本'],
        [['k', BREAK_BACK, BREAK_BACK, 'compose'], '日本'],
        [[BREAK_BACK, 'compose', UNDO, 'Backspace']]
      ]
    : []),
  ...(process.platform === 'darwin' ? [[['Meta+Backspace']], [['k', 'Meta+Backspace', 'Meta+Backspace']]] : [])
];
const inMark = (open, close, lead = '', tail = '') => [`${lead}we ${open}love${close} summer days${tail}`, (words) => `${lead}we ${open}love${words}${close} summer days${tail}`];
const PARTED = [
  inMark('**', '**'),
  [`we [love]${LINK} summer days`, (words) => `we [love]${LINK}${words} summer days`],
  inMark('{lg|', '}', '- ', '\n- tea'),
  inMark('*', '*'),
  inMark('~~', '~~'),
  inMark('{lg|**', '**}', '> '),
  inMark('*', '*', '# '),
  [`we [love]${LINK} *summer* days`, (words) => `we [love]${LINK}${words} *summer* days`],
  inMark('', '')
];
for (const phone of [false, true])
  for (const [i, [md, want]] of (phone ? PARTED.slice(0, 3) : PARTED).entries())
    for (const [keys, words = ''] of phone ? TAKEN.slice(0, 4) : i > 0 ? TAKEN.slice(0, 6) : TAKEN)
      CASES.push([
        `${phone ? 'phone' : 'desktop'}: enter, ${keys.join(', ')} keep the space over a picked break in ${JSON.stringify(md)}`,
        async (browser, user) => {
          const page = await edit(browser, user, phone, md, async ({ page, caret, seen }) => {
            await caret('love');
            await pickedAway(page, ['Enter', ...keys]);
            const now = (await page.locator(INK).innerText()).replace(/\u00a0/g, ' ').trimEnd();
            expect(now === seen.trimEnd().replace('love', `love${words}`), `the box shows ${JSON.stringify(now)}`);
            await page.keyboard.type('y');
            return want(`${words}y`);
          });
          expect(typedIn(page).startsWith(`we love${words}y summer days`), `the page has ${page}`);
        }
      ]);
const RED = '**red** **green** blue days';
const RED_THREE = `- [red]${LINK} *green* {lg|blue} days\n- tea`;
const PICK_BACK = [BREAK_BACK, 'Backspace'];
for (const [md, behind, taken, keys, box, want] of [
  [RED, ['red', 'green'], ['green', 'blue'], PICK_BACK, 'red green blue days', '**red** **greenx** blue days'],
  [RED, ['red', 'green'], ['green', 'blue'], [BREAK_BACK, 'q'], 'redq greenq blue days', '**redq** **greenqx** blue days'],
  [RED, ['green', 'red'], ['green', 'blue'], ['ArrowLeft', 'Delete'], 'red green blue days', '**red** **greenx** blue days'],
  [RED_THREE, ['red', 'green', 'blue'], ['green', 'blue', 'days'], PICK_BACK, 'red green blue days', `- [red]${LINK} *green* {lg|bluex} days\n- tea`],
  [RED_THREE, ['red', 'green', 'blue'], ['blue', 'green', 'days'], PICK_BACK, 'red green blue days', `- [red]${LINK} *green* {lg|bluex} days\n- tea`],
  [RED_THREE, ['red', 'green', 'blue'], ['blue', 'days', 'green'], ['Backspace'], 'red green blue days', `- [red]${LINK}x *green* {lg|blue} days\n- tea`],
  ['**red** green days', ['red', 'gre'], ['gre', 'en'], PICK_BACK, 'red green days', '**red** grexen days']
])
  for (const phone of [false, true])
    CASES.push([
      `${phone ? 'phone' : 'desktop'}: enter behind ${behind.join(', ')}, then ${keys.join(', ')} before ${taken.join(', ')} keep every space in ${JSON.stringify(md)}`,
      async (browser, user) => {
        const page = await edit(browser, user, phone, md, async ({ page, caret }) => {
          for (const word of behind) {
            await caret(word);
            await page.keyboard.press('Enter');
          }
          for (const word of taken) {
            await caret(word, 0);
            await presses(page, ...keys);
          }
          const now = (await page.locator(INK).innerText()).replace(/\u00a0/g, ' ').split('\n')[0];
          expect(now === box, `the box shows ${JSON.stringify(now)}`);
          await page.keyboard.type('x');
          return want;
        });
        expect(page.length > 0 && typedIn(page).replace('x', '').startsWith(box), `the page has ${page}`);
      }
    ]);
const GAP_ROWS = (page) => page.locator(INK).evaluate((el) => [...el.children].map((line) => line.textContent.replace(/\u00a0/g, ' ').replace(/\u200b/g, '')).join('|'));
const GAP_MARKS = [(w) => `**${w}**`, (w) => `*${w}*`, (w) => `~~${w}~~`, (w) => `{lg|${w}}`, (w) => `[${w}]${LINK}`, (w) => `***${w}***`];
for (const [keys, box, want] of [
  [['Enter'], 'love| blue green', (m) => `love\n\nx ${m} green`],
  [['Enter', 'Backspace'], 'love blue green', (m) => `lovex ${m} green`],
  [['Enter', ...PICK_BACK], 'love blue green', (m) => `lovex ${m} green`],
  [['Enter', ...PICK_BACK, 'ArrowRight', 'Backspace'], 'loveblue green', (m) => `lovex${m} green`],
  [['Enter', BREAK_BACK, 'q'], 'loveq blue green', (m) => `loveqx ${m} green`],
  [['Enter', UNDO], 'love blue green', (m) => `lovex ${m} green`],
  [['Enter', UNDO, REDO, ...PICK_BACK], 'love blue green', (m) => `lovex ${m} green`],
  [['Space', 'Enter', ...PICK_BACK], 'love  blue green', (m) => `love x ${m} green`],
  ...(process.platform === 'darwin' && ENGINE === 'chromium' ? [[['Enter', 'Alt+Backspace'], 'love blue green', (m) => `lovex ${m} green`]] : [])
])
  for (const phone of [false, true])
    for (const mark of phone || keys.length !== 3 ? GAP_MARKS.slice(0, 1) : GAP_MARKS)
      CASES.push([
        `${phone ? 'phone' : 'desktop'}: ${keys.join(', ')} behind a plain word show the spaces that are there in ${JSON.stringify(`love ${mark('blue')} green`)}`,
        async (browser, user) => {
          const page = await edit(browser, user, phone, `love ${mark('blue')} green`, async ({ page }) => {
            await page.locator(INK).click();
            await pressAll(page, [...Array(16).fill('ArrowLeft'), ...Array(4).fill('ArrowRight'), ...keys]);
            const now = await GAP_ROWS(page);
            expect(now === box, `the box shows ${JSON.stringify(now)}`);
            await page.keyboard.type('x');
            return want(mark('blue'));
          });
          expect(!/ {2}|&nbsp;|\u00a0/.test(page), `the page has ${page}`);
        }
      ]);
const RED_GREEN = '**red** **green** blue';
const ONE_TWO = 'one two three';
const BOLD_LINE = 'one\n\n**two** three';
const NO_FLAT_LINE = (page) => page.locator(INK).evaluate((el) => [...el.children].every((line) => line.getBoundingClientRect().height > 5));
const overTwo = ['Enter', ...Array(3).fill('Shift+ArrowRight'), 'k'];
const overEmpty = ['Enter', 'Enter', 'ArrowRight', BREAK_BACK, BREAK_BACK, 'ControlOrMeta+b', 'Enter'];
for (const [md, at, keys, box, want] of [
  [RED_GREEN, 'red', ['Enter', 'x', 'ArrowLeft', 'Backspace'], 'redx green blue', '**redqx green** blue'],
  [RED_GREEN, 'red', ['Enter', 'Enter', 'x', 'ArrowLeft', 'Backspace', 'Backspace'], 'redx green blue', '**redqx green** blue'],
  [RED_GREEN, 'red', ['Enter', 'Enter', 'Enter', 'x', 'ArrowLeft', 'Backspace', 'Backspace', 'Backspace'], 'redx green blue', '**redqx green** blue'],
  [RED_GREEN, 'red', ['Enter', 'x', 'ArrowLeft', 'ArrowLeft', 'Delete'], 'redx green blue', '**redqx green** blue'],
  [RED_GREEN, 'red', ['Enter', 'x', 'ArrowLeft', ...PICK_BACK], 'redx green blue', '**redqx green** blue'],
  [ONE_TWO, 'one', ['Enter', 'Delete', 'Backspace'], 'onetwo three', 'oneqtwo three'],
  [ONE_TWO, 'one', [...overTwo, 'ArrowLeft', 'Backspace'], 'oneko three', 'oneqko three'],
  [ONE_TWO, 'one', [...overTwo, 'e', 'ArrowLeft', 'Enter', 'ArrowLeft', 'ArrowLeft', ...PICK_BACK], 'onek|eo three', 'oneqk\n\neo three'],
  [BOLD_LINE, 'one', overEmpty, 'one||two three', null],
  [BOLD_LINE, 'one', [...overEmpty, 'Backspace'], 'one|two three', null],
  [BOLD_LINE, 'one', [...overEmpty, 'Backspace', 'Backspace'], 'onetwo three', 'oneq**two** three']
])
  for (const phone of [false, true])
    CASES.push([
      `${phone ? 'phone' : 'desktop'}: ${keys.join(', ')} behind ${at} leave every space and line as the person made them in ${JSON.stringify(md)}`,
      async (browser, user) => {
        const page = await edit(browser, user, phone, md, async ({ page, caret }) => {
          await caret(at);
          await presses(page, ...keys);
          const now = await GAP_ROWS(page);
          expect(now === box, `the box shows ${JSON.stringify(now)}`);
          expect(await NO_FLAT_LINE(page), 'a line has no height');
          if (want === null) return md;
          await page.keyboard.type('q');
          return want;
        });
        const shown = typedIn(page.replace(/<\/p><p>/g, '|'));
        const words = box.replace('||', '|');
        expect(shown === words || shown.replace('q', '') === words, `the page has ${page}`);
      }
    ]);
const RED_PLAIN = '**red** green blue';
const gone = (word) => [[word], ...Array(word.length).fill('Backspace')];
const RIDGE = ['Enter', ...' ridge', ['ridge', 0], 'ArrowLeft'];
const WINTER = ['Enter', ...gone('green'), ...'winter', ['winter', 0]];
for (const [what, md, keys, box, want] of [
  ['a word begun with a space, the break picked', RED_PLAIN, [...RIDGE, ...PICK_BACK], 'red ridge green blue', '**redq** ridge green blue'],
  ['a word begun with a space, the break picked and deleted forward', RED_PLAIN, [...RIDGE, BREAK_BACK, 'Delete'], 'red ridge green blue', '**redq** ridge green blue'],
  ['a word begun with a space, the break picked from the line above', RED_PLAIN, [...RIDGE, ['red'], 'Shift+ArrowRight', 'Backspace'], 'red ridge green blue', '**redq** ridge green blue'],
  ['a word begun with a space, the break picked', RED_GREEN, [...RIDGE, ...PICK_BACK], 'red ridge green blue', '**redq ridge green** blue'],
  ['two breaks and a word begun with a space, both picked', RED_PLAIN, ['Enter', ...RIDGE, ...PICK_BACK, ...PICK_BACK], 'red ridge green blue', '**redq** ridge green blue'],
  ['a word begun with a space, the break picked', `[red]${LINK} green blue`, [...RIDGE, ...PICK_BACK], 'red ridge green blue', `[red]${LINK}q ridge green blue`],
  ['a word begun with a space, enter behind it and a letter', RED_PLAIN, ['Enter', ...' grove', 'Enter', 'k', ['k', 0], 'Backspace', ['grove', 0], 'ArrowLeft', 'Backspace'], 'red grovek green blue', '**redq** grovek green blue'],
  ['the first word deleted and typed again', RED_PLAIN, [...WINTER, 'Backspace'], 'red winter blue', '**redq** winter blue'],
  ['the first word deleted and typed again, the break picked', RED_PLAIN, [...WINTER, ...PICK_BACK], 'red winter blue', '**redq** winter blue'],
  ['the first word deleted and typed again, delete from the line above', RED_PLAIN, [...WINTER, ['red'], 'Delete'], 'red winter blue', '**redq** winter blue'],
  ['two breaks, the first word deleted and typed again', RED_PLAIN, ['Enter', ...WINTER, 'Backspace', 'Backspace'], 'red winter blue', '**redq** winter blue'],
  ['the first word deleted and typed again', '- {lg|red} green blue\n- tea', [...WINTER, 'Backspace'], 'red winter blue', '- {lg|redq} winter blue\n- tea'],
  ['letters put there and the first word deleted with them and typed again', RED_PLAIN, ['Enter', ...'ridge', ...gone('ridgegreen'), ...'winter', ['winter', 0], 'Backspace'], 'red winter blue', '**redq** winter blue']
])
  for (const phone of [false, true])
    CASES.push([
      `${phone ? 'phone' : 'desktop'}: enter, ${what} and the break taken back keep every space in ${JSON.stringify(md)}`,
      async (browser, user) => {
        const page = await edit(browser, user, phone, md, async ({ page, caret }) => {
          await caret('red');
          for (const key of keys) await (Array.isArray(key) ? caret(...key) : page.keyboard.press(key));
          const now = await page.locator(INK).evaluate((el) => el.querySelector('p,li').textContent.replace(/\u00a0/g, ' ').replace(/\u200b/g, ''));
          expect(now === box, `the box shows ${JSON.stringify(now)}`);
          await page.keyboard.type('q');
          return want;
        });
        const shown = typedIn(page.replace(/<\/li>/g, '|')).trim();
        expect(shown.split('|')[0].replace('q', '') === box, `the page has ${page}`);
      }
    ]);
CASES.push([
  'enter, two lines pasted over the picked break keep the space behind them',
  async (browser, user) => {
    const page = await edit(browser, user, false, 'we **love** summer days', async ({ page, caret }) => {
      await caret('love');
      await pickedAway(page, ['Enter', BREAK_BACK, 'paste two lines']);
      const now = (await page.locator(INK).innerText()).replace(/\n+/g, '\n').trimEnd();
      expect(now === 'we lovea\nb summer days', `the box shows ${JSON.stringify(now)}`);
      await page.keyboard.type('y');
      return 'we **lovea**\n\nby summer days';
    });
    expect(typedIn(page).endsWith('by summer days'), `the page has ${page}`);
  }
]);

const LINES_IN = [
  ['behind the marked word', 7, 0, 'a\nb', [], 'we lovea|b summer', (m, link) => (link ? `we ${m('love')}a\n\nb summer` : `we ${m('lovea')}\n\nb summer`)],
  ['behind the marked word, a break first', 7, 0, '\nand', [], 'we love|and summer', (m) => `we ${m('love')}\n\nand summer`],
  ['behind the marked word, joined with Backspace', 7, 0, 'a\nb', ['ArrowLeft', 'Backspace'], 'we loveab summer', (m, link) => (link ? `we ${m('love')}ab summer` : `we ${m('lovea')}b summer`)],
  ['behind the marked word, joined with a picked break', 7, 0, 'a\nb', ['ArrowLeft', BREAK_BACK, 'Backspace'], 'we loveab summer', (m, link) => (link ? `we ${m('love')}ab summer` : `we ${m('lovea')}b summer`)],
  ['behind the marked word, undone', 7, 0, 'a\nb', [UNDO], 'we love summer', (m) => `we ${m('love')} summer`],
  ['behind the marked word, undone and redone', 7, 0, 'a\nb', [UNDO, REDO], 'we lovea|b summer', (m, link) => (link ? `we ${m('love')}a\n\nb summer` : `we ${m('lovea')}\n\nb summer`)],
  ['over the marked word', 3, 4, 'a\nb', [], 'we a|b summer', (m) => `we ${m('a')}\n\nb summer`],
  ['over the word in front', 0, 2, 'a\nb', [], 'a|b love summer', (m) => `a\n\nb ${m('love')} summer`],
  ['in front of its space', 2, 0, 'a\nb', [], 'wea|b love summer', (m) => `wea\n\nb ${m('love')} summer`]
];
const fromStart = async (page, right, picked) => {
  await page.locator(INK).click();
  await pressAll(page, [...Array(40).fill('ArrowLeft'), ...Array(right).fill('ArrowRight'), ...Array(picked).fill('Shift+ArrowRight')]);
};
for (const phone of [false, true])
  for (const [what, right, picked, words, keys, box, want] of LINES_IN)
    for (const mark of phone || keys.length > 1 ? GAP_MARKS.slice(0, 1) : GAP_MARKS)
      CASES.push([
        `${phone ? 'phone' : 'desktop'}: lines pasted ${what} keep every space once in ${JSON.stringify(`we ${mark('love')} summer`)}`,
        async (browser, user) => {
          const page = await edit(browser, user, phone, `we ${mark('love')} summer`, async ({ page }) => {
            await fromStart(page, right, picked);
            const was = await wordsIn(page);
            await pasteWords(page, words);
            const put = await wordsIn(page);
            expect(!put.includes('&nbsp;'), `the paste leaves ${put}`);
            await pressAll(page, keys);
            const left = await wordsIn(page);
            if (keys.at(-1) === UNDO) expect(left === was, `the undo leaves ${left}`);
            if (keys.at(-1) === REDO) expect(left === put, `the redo leaves ${left}`);
            const now = await GAP_ROWS(page);
            expect(now === box, `the box shows ${JSON.stringify(now)}`);
            return want(mark, mark('').startsWith('['));
          });
          const rows = page.split('</p>').map(typedIn).filter(Boolean).join('|');
          expect(rows === box, `the page has ${page}`);
        }
      ]);
const wider = (line) => line.replace(' tiny', '  tiny');
const boldLink = (line) => `one\n\n${line.replace(/^\S+/, `**[new]${LINK}**`)}\n\nsix`;
const LINES_OVER = [
  ['the first word and a plain one', 0, 8, 'a\nb', [], 'a|bq day out', (m, link) => `${link ? 'a' : m('a')}\n\nbq day ${m('out')}`],
  ['the first word and a plain one, three', 0, 8, 'a\nb\nc', [], 'a|b|cq day out', (m, link) => `${link ? 'a' : m('a')}\n\nb\n\ncq day ${m('out')}`],
  ['the first word and a plain one, a break first', 0, 8, '\na', [], 'aq day out', (m, link) => `${link ? 'aq' : m('aq')} day ${m('out')}`],
  ['the end of the first word and a plain one', 1, 7, 'a\nb', [], 'na|bq day out', (m, link) => `${link ? `${m('n')}a` : m('na')}\n\nbq day ${m('out')}`],
  ['the first word and up to the next marked one', 0, 12, 'a\nb', [], 'a|bq out', (m, link) => `${link ? 'a' : m('a')}\n\nbq ${m('out')}`],
  ['the first word and a plain one, undone and redone', 0, 8, 'a\nb', [UNDO, REDO], 'a|bq day out', (m, link) => `${link ? 'a' : m('a')}\n\nbq day ${m('out')}`],
  ['the first word and a plain one, undone', 0, 8, 'a\nb', [UNDO], 'new tiny day out', (m) => `${m('new')} tiny day ${m('out')}`],
  ['the first word and a plain one, joined with Backspace', 0, 8, 'a\nb', ['ArrowLeft', 'Backspace'], 'aqb day out', (m) => `${m('aq')}b day ${m('out')}`],
  ['the first word and a plain one in a middle line', 0, 8, 'a\nb', [], 'one|a|bq day out|six', (m) => `one\n\n${m('a')}\n\nbq day ${m('out')}\n\nsix`, (line) => `one\n\n${line}\n\nsix`],
  ['the first word and a plain one in a list', 0, 8, 'a\nb', [], 'one|a|bq day out|six', (m) => `- one\n- ${m('a')}\n- bq day ${m('out')}\n- six`, (line) => `- one\n- ${line}\n- six`],
  ['a whole line and the first word of the next', 0, 20, 'a\nb', [], 'a|bq end here', (m, link) => `${link ? 'a' : m('a')}\n\nbq end here`, (line) => `${line}\n\nsix end here`],
  ['the first word, a space in the first of them', 0, 3, 'a b\nc', [], 'a b|cq tiny day out', (m, link) => `${link ? 'a b' : m('a b')}\n\ncq tiny day ${m('out')}`],
  ['the first word, a space in the first of three', 0, 3, 'a b\nc\nd', [], 'a b|c|dq tiny day out', (m, link) => `${link ? 'a b' : m('a b')}\n\nc\n\ndq tiny day ${m('out')}`],
  ['the first word, a space in every one', 0, 3, 'a b\nc d', [], 'a b|c dq tiny day out', (m, link) => `${link ? 'a b' : m('a b')}\n\nc dq tiny day ${m('out')}`],
  ['the first word, a space in the first of them, undone and redone', 0, 3, 'a b\nc', [UNDO, REDO], 'a b|cq tiny day out', (m, link) => `${link ? 'a b' : m('a b')}\n\ncq tiny day ${m('out')}`],
  ['the first word, a space in the first of them, undone', 0, 3, 'a b\nc', [UNDO], 'new tiny day out', (m) => `${m('new')} tiny day ${m('out')}`],
  ['the first word, a space in the first of them, joined with Backspace', 0, 3, 'a b\nc', ['ArrowLeft', 'Backspace'], 'a bqc tiny day out', (m) => `${m('a bq')}c tiny day ${m('out')}`],
  ['the first word, a tab in the first of them', 0, 3, 'a\tb\nc', [], 'a b|cq tiny day out', (m, link) => `${link ? 'a b' : m('a b')}\n\ncq tiny day ${m('out')}`],
  ['the first word, an empty one first', 0, 3, '\na\nb', [], 'a|bq tiny day out', (m, link) => `${link ? 'a' : m('a')}\n\nbq tiny day ${m('out')}`],
  ['the first word in a middle line, a space in the first of them', 0, 3, 'a b\nc', [], 'one|a b|cq tiny day out|six', (m) => `one\n\n${m('a b')}\n\ncq tiny day ${m('out')}\n\nsix`, (line) => `one\n\n${line}\n\nsix`],
  ['the first word in a list, a space in the first of them', 0, 3, 'a b\nc', [], 'one|a b|cq tiny day out|six', (m) => `- one\n- ${m('a b')}\n- cq tiny day ${m('out')}\n- six`, (line) => `- one\n- ${line}\n- six`],
  ['the first word and a plain one, a space in the first of them', 0, 8, 'a b\nc', [], 'a b|cq day out', (m, link) => `${link ? 'a b' : m('a b')}\n\ncq day ${m('out')}`],
  ['the first word, two spaces behind it,', 0, 3, 'ab\nc', [], 'ab|cq tiny day out', (m) => `${m('ab')}\n\ncq tiny day ${m('out')}`, wider],
  ['the end of the first word, two spaces behind it,', 1, 2, 'ab\nc', [], 'nab|cq tiny day out', (m) => `${m('nab')}\n\ncq tiny day ${m('out')}`, wider],
  ['the first word, two spaces behind it, undone and redone', 0, 3, 'ab\nc', [UNDO, REDO], 'ab|cq tiny day out', (m) => `${m('ab')}\n\ncq tiny day ${m('out')}`, wider],
  ['the first word, two spaces behind it, undone', 0, 3, 'ab\nc', [UNDO], 'new tiny day out', (m) => `${m('new')} tiny day ${m('out')}`, wider],
  ['the first word in a list, three spaces behind it,', 0, 3, 'ab\nc', [], 'one|ab|cq tiny day out|six', (m) => `- one\n- ${m('ab')}\n- cq tiny day ${m('out')}\n- six`, (line) => `- one\n- ${wider(wider(line))}\n- six`],
  ['a bold link', 0, 3, 'h\nb c', [], 'one|h|b cq tiny day out|six', (m) => `one\n\n${ENGINE === 'webkit' ? `**[h]${LINK}**` : '**h**'}\n\nb cq tiny day ${m('out')}\n\nsix`, boldLink],
  ['a bold link, undone and redone', 0, 3, 'h\nb c', [UNDO, REDO], 'one|h|b cq tiny day out|six', (m) => `one\n\n${ENGINE === 'webkit' ? `**[h]${LINK}**` : '**h**'}\n\nb cq tiny day ${m('out')}\n\nsix`, boldLink]
];
const shownLines = (page) => page.locator(INK).evaluate((el) => [...el.querySelectorAll('p,li')].map((line) => line.innerText.replace(/\u00a0/g, ' ').replace(/[\u200b\n]/g, '')).join('|'));
for (const phone of [false, true])
  for (const [what, right, picked, words, keys, rows, want, around = (line) => line] of LINES_OVER)
    for (const mark of phone || keys.length || rows.startsWith('one') ? GAP_MARKS.slice(0, 1) : GAP_MARKS) {
      const md = around(`${mark('new')} tiny day ${mark('out')}`);
      const fold = (text) => (md.includes('  ') ? text.replace(/(?:[ \u00a0]|&nbsp;){2,}/g, ' ') : text);
      CASES.push([
        `${phone ? 'phone' : 'desktop'}: lines pasted over ${what} keep the space behind them in ${JSON.stringify(md)}`,
        async (browser, user) => {
          const page = await edit(browser, user, phone, md, async ({ page, caret }) => {
            await caret('new', 0);
            await pressAll(page, [...Array(right).fill('ArrowRight'), ...Array(picked).fill('Shift+ArrowRight')]);
            const was = fold(await wordsIn(page));
            await pasteWords(page, words);
            await pressAll(page, keys);
            const now = fold(await wordsIn(page));
            expect(!now.includes('&nbsp;'), `the box holds ${now}`);
            if (keys.at(-1) === UNDO) expect(now === was, `the undo leaves ${now}`);
            else await page.keyboard.type('q');
            const shown = fold(await shownLines(page));
            expect(shown.replace(/^\|/, '') === rows, `the box shows ${JSON.stringify(shown)}`);
            return want(mark, mark('').startsWith('['));
          });
          const seen = page.split(/<\/(?:p|li)>/).map((row) => typedIn(row).trim()).filter(Boolean).join('|');
          expect(seen === rows, `the page has ${page}`);
        }
      ]);
    }
const inserted = (page, words) => page.keyboard.insertText(words);
const LINE_OVER = [
  ['pasted over two words', 8, pasteWords, 'a b', [], 'a bq day out'],
  ['pasted over one word', 3, pasteWords, 'a b', [], 'a bq tiny day out', 'tiny day'],
  ['pasted over two words, undone', 8, pasteWords, 'a b', [UNDO], 'new tiny day out'],
  ['pasted over two words, undone and redone', 8, pasteWords, 'a b', [UNDO, REDO], 'a bq day out'],
  ['pasted over two words, undone and redone twice', 8, pasteWords, 'a b', [UNDO, REDO, UNDO, REDO], 'a bq day out'],
  ['with a tab, pasted over two words', 8, pasteWords, 'a\tb', [], 'a bq day out'],
  ['of emoji, pasted over two words', 8, pasteWords, '🎉 🎈', [], '🎉 🎈q day out'],
  ['put in at once over two words', 8, inserted, 'a b', [], 'a bq day out'],
  ['put in at once over two words, undone', 8, inserted, 'a b', [UNDO], 'new tiny day out'],
  ['put in at once over two words, undone and redone', 8, inserted, 'a b', [UNDO, REDO], 'a bq day out'],
  ['pasted over two words of a middle line', 8, pasteWords, 'a b', [], 'one|a bq day out|six', 'day', (line) => `one\n\n${line}\n\nsix`],
  ['pasted over two words of a list', 8, pasteWords, 'a b', [], 'one|a bq day out|six', 'day', (line) => `- one\n- ${line}\n- six`],
  ...[2, 3].flatMap((spaces) =>
    [
      ['pasted', pasteWords, 'a b', []],
      ['with a space in front, pasted', pasteWords, ' a b', []],
      ['pasted, undone', pasteWords, 'a b', [UNDO]],
      ['pasted, undone and redone', pasteWords, 'a b', [UNDO, REDO]],
      ['pasted, undone and redone twice', pasteWords, 'a b', [UNDO, REDO, UNDO, REDO]],
      ['put in at once', inserted, 'a b', []],
      ['put in at once, undone', inserted, 'a b', [UNDO]],
      ['put in at once, undone and redone', inserted, 'a b', [UNDO, REDO]],
      ['pasted in a middle line', pasteWords, 'a b', [], (line) => `one\n\n${line}\n\nsix`],
      ['pasted in a list', pasteWords, 'a b', [], (line) => `- one\n- ${line}\n- six`],
      ['pasted in a list, undone and redone', pasteWords, 'a b', [UNDO, REDO], (line) => `- one\n- ${line}\n- six`]
    ].map(([what, put, words, keys, around = (line) => line]) => {
      const row = keys.at(-1) === UNDO ? 'new tiny day out' : 'a bq day out';
      return [`over two words with ${spaces} spaces behind them, ${what}`, 8, put, words, keys, around('x') === 'x' ? row : `one|${row}|six`, 'day', around, ' '.repeat(spaces)];
    })
  )
];
for (const phone of [false, true])
  for (const [what, picked, put, words, keys, rows, marked = 'day', around = (line) => line, gap = ' '] of LINE_OVER)
    for (const mark of phone || keys.length || rows.startsWith('one') ? GAP_MARKS.slice(0, 1) : GAP_MARKS) {
      const rest = `${mark(marked)} out`;
      const md = around(`${'new tiny'.slice(0, picked)}${gap}${rest}`);
      const tidy = (text) => (gap === ' ' ? text : text.replace(/^ | (?= )/g, ''));
      CASES.push([
        `${phone ? 'phone' : 'desktop'}: one line ${what} keeps the space behind it in ${JSON.stringify(md)}`,
        async (browser, user) => {
          const page = await edit(browser, user, phone, md, async ({ page, caret }) => {
            await caret('new', 0);
            await pressAll(page, Array(picked).fill('Shift+ArrowRight'));
            const was = await wordsIn(page);
            await put(page, words);
            await pressAll(page, keys);
            const now = await wordsIn(page);
            expect(ENGINE !== 'chromium' || !now.replace(words.startsWith(' ') ? `>&nbsp;${words.trim()}` : '', '').includes('&nbsp;'), `the box holds ${now}`);
            if (keys.at(-1) === UNDO) expect(now === was, `the undo leaves ${now}`);
            else await page.keyboard.type('q');
            const shown = tidy(await shownLines(page));
            expect(shown === rows, `the box shows ${JSON.stringify(shown)}`);
            return around(`${keys.at(-1) === UNDO ? 'new tiny'.slice(0, picked) : `${words.replace('\t', ' ').trim()}q`} ${rest}`);
          });
          const seen = page.split(/<\/(?:p|li)>/).map((row) => tidy(typedIn(row)).trim()).filter(Boolean).join('|');
          expect(seen === rows, `the page has ${page}`);
        }
      ]);
    }
const pickSunny = Array(5).fill('Shift+ArrowRight');
const FIRST_GONE = [
  ['picked and deleted with backspace', 0, [...pickSunny, 'Backspace']],
  ['picked and deleted with delete', 0, [...pickSunny, 'Delete']],
  ['picked and cut', 0, [...pickSunny, 'ControlOrMeta+x']],
  ['deleted letter by letter', 5, Array(5).fill('Backspace')],
  ...(ENGINE === 'chromium'
    ? [
        ['deleted as a word', 5, [WORD_BACK]],
        ['deleted, undone and redone', 0, [...pickSunny, 'Backspace', UNDO, REDO]]
      ]
    : [])
];
const GONE_IN = [
  ['a line', (line) => line],
  ['a line after a soft break', (line) => `one\n${line}`],
  ['a list', (line) => `- one\n- ${line}\n- six`],
  ['a quote', (line) => `> ${line}`],
  ['a line with two spaces behind the word', (line) => line.replace('sunny ', 'sunny  ')]
];
for (const phone of [false, true])
  for (const [where, around] of phone ? GONE_IN.slice(0, 1) : GONE_IN)
    for (const [what, from, keys] of FIRST_GONE)
      for (const mark of phone || where !== 'a line' ? GAP_MARKS.slice(0, 1) : GAP_MARKS) {
        const md = around(`sunny ${mark('day')} out`);
        const tidy = (text) => (ENGINE === 'webkit' ? text.replace(/ +/g, ' ') : text);
        CASES.push([
          `${phone ? 'phone' : 'desktop'}: the first word of ${where} ${what} keeps the next one off ${JSON.stringify(md)}`,
          async (browser, user) => {
            const page = await edit(browser, user, phone, md, async ({ page, caret }) => {
              await caret('sunny', from);
              await pressAll(page, keys);
              await page.keyboard.type('alpha');
              const shown = tidy(await page.locator(INK).evaluate((el) => el.innerText.replace(/\s/g, ' ')));
              expect(shown.includes('alpha day out'), `the box shows ${JSON.stringify(shown)}`);
              return around(`alpha ${mark('day')} out`).replace('alpha  ', 'alpha ');
            });
            const seen = typedIn(page.replace(/<br>/g, ' '));
            expect(seen.includes('alpha day out') && page.replace(/<[^>]*>/g, '|').includes('alpha |'), `the page has ${page}`);
          }
        ]);
      }
for (const md of ENGINE === 'chromium' ? ['sunny **day** out', 'sunny  **day** out', 'sunny   [day](https://x.example/a) out'] : [])
  for (const [what, key] of [
    ['deleted', 'Backspace'],
    ['cut', 'ControlOrMeta+x']
  ])
    CASES.push([
      `the first word of a line ${what} and a new one typed, undone step by step in ${JSON.stringify(md)}`,
      async (browser, user) =>
        void (await edit(browser, user, false, md, async ({ page, caret }) => {
          await caret('sunny', 0);
          const was = await wordsIn(page);
          await pressAll(page, [...pickSunny, key]);
          await page.keyboard.type('alpha');
          const steps = [await wordsIn(page)];
          while (steps.at(-1) !== was && steps.length < 9) {
            await page.keyboard.press(UNDO);
            steps.push(await wordsIn(page));
          }
          expect(steps.at(-1) === was, `the undos leave ${steps.join(' then ')}`);
          const glued = steps.find((step) => !/^<p>(?:\w* +|\w*&nbsp;)</.test(step));
          expect(!glued, `an undo leaves ${glued}`);
          return md.replace(/ +/g, ' ');
        }))
    ]);
for (const [what, picked, want] of [
  ['the first word', 5, '**day** out'],
  ['all words', 13, '']
])
  CASES.push([
    `${what} of a line deleted, nothing typed, saves no space`,
    async (browser, user) => {
      const page = await edit(browser, user, false, 'sunny **day** out', async ({ page, caret }) => {
        await caret('sunny', 0);
        await pressAll(page, [...Array(picked).fill('Shift+ArrowRight'), 'Backspace']);
        return want;
      });
      expect(page === (want && '<p><strong>day</strong> out</p>'), `the page has ${page}`);
    }
  ]);
const MANY_LINES = Array.from({ length: 1500 }, (_, i) => `line ${i + 1}`).join('\n');
for (const [what, right, picked, end, md = 'we **love** summer'] of [
  ['behind the bold word', 7, 0, ' summer'],
  ['over a pick that starts at the bold word', 3, 6, 'ummer'],
  ['in front of the bold word', 3, 0, 'love** summer'],
  ['over the bold word and a plain one', 3, 7, ' all summer', 'we **love** it all summer'],
  ['over the rest of the line behind the bold word', 7, 7, '**'],
  ['over a sized word', 3, 4, '', 'we {lg|love}']
])
  CASES.push([
    `too many lines pasted ${what} fill the box and are cut only at its end`,
    async (browser, user) =>
      void (await edit(browser, user, false, md, async ({ page }) => {
        await fromStart(page, right, picked);
        const saved = page.waitForRequest((req) => req.method() === 'PUT' && req.url().endsWith('/about-blocks'));
        await pasteWords(page, MANY_LINES);
        const { md: kept } = (await saved).postDataJSON().blocks[0];
        expect(kept.length > 9985 && kept.length <= 10000, `${kept.length} letters are saved`);
        expect(kept.endsWith(end), `it ends in ${JSON.stringify(kept.slice(-30))}`);
        expect((await page.locator('#about-box-full').count()) > 0, 'nothing says the end was left out');
        return kept;
      }))
  ]);

async function otherPage(page, html) {
  await page.waitForTimeout(800);
  await page.evaluate(
    (srcdoc) =>
      new Promise((done) => {
        const frame = Object.assign(document.createElement('iframe'), { id: 'other-page', srcdoc, onload: done });
        frame.style.cssText = 'position: fixed; left: 10px; bottom: 10px; width: 260px; height: 130px; z-index: 2147483647; border: 0; background: white';
        document.body.append(frame);
      }),
    `<!doctype html><body style="margin: 20px">${html}`
  );
}

async function dragIn(page, word) {
  const [from, to] = await page.evaluate(
    ([where, text]) => {
      const middle = (box, x) => [x, box.top + box.height / 2];
      const frame = document.querySelector('#other-page');
      const away = frame.contentDocument;
      const first = away.querySelector('#from')?.firstChild;
      const picked = frame.contentWindow.getSelection();
      if (first) picked.setBaseAndExtent(first, 4, away.querySelector('#to').firstChild, 5);
      else picked.selectAllChildren(away.querySelector('#words'));
      const inner = [...picked.getRangeAt(0).getClientRects()].find((box) => box.width > 3 && box.height > 3);
      const outer = frame.getBoundingClientRect();
      const start = middle(inner, inner.left + Math.min(inner.width / 2, 10));
      const walk = document.createTreeWalker(document.querySelector(where), NodeFilter.SHOW_TEXT);
      for (let t = walk.nextNode(); t; t = walk.nextNode()) {
        const i = t.data.indexOf(text);
        if (i < 0) continue;
        const r = document.createRange();
        r.setStart(t, i);
        r.setEnd(t, i + text.length);
        const box = r.getBoundingClientRect();
        return [[outer.left + start[0], outer.top + start[1]], middle(box, box.right)];
      }
      throw new Error(`no ${text}`);
    },
    [INK, word]
  );
  await drag(page, from, to);
  await page.waitForTimeout(200);
}

CASES.push([
  'words dragged in from another page take the look of their place',
  async (browser, user) =>
    void (await edit(browser, user, false, '**one end**\n\n*two end*\n\n~~six end~~\n\nten end', async ({ page }) => {
      await otherPage(page, '<b>moss <i id="words" style="font: 400 30px serif; color: red; background: yellow">elk</i></b>');
      for (const word of ['one', 'two', 'six', 'ten']) await dragIn(page, word);
      const styled = await page.locator(`${INK} [style]`).count();
      expect(styled === 0, `${styled} dropped styles are in the box`);
      return '**oneelk end**\n\n*twoelk end*\n\n~~sixelk end~~\n\ntenelk end';
    }))
]);

const BROUGHT = [
  ['two lines', '<div id="words">one<br>two</div>', ['one', 'two']],
  ['two paragraphs', '<div id="words"><p style="margin: 0">one two</p><p style="margin: 0">six ten</p></div>', ['one two', 'six ten']],
  ['the end of a paragraph and the start of the next', '<p id="from">one two</p><p id="to">three four</p>', ['two', 'three']],
  ['a list', '<ul id="words"><li>one</li><li>two b</li><li>six</li></ul>', ['one', 'two b', 'six']],
  ['a list in a list', '<ul id="words"><li>one<ul><li>two</li></ul></li><li>six</li></ul>', ['one', 'two', 'six']],
  ['two boxes side by side', '<div id="words" style="display: flex"><div>one</div><div>two</div></div>', ['one', 'two']],
  ['a table', '<table id="words"><tr><td>one</td><td>two</td></tr><tr><td>six</td><td>ten</td></tr></table>', ['one two', 'six ten']],
  ['headings', '<div id="words"><h3>one</h3><h4>two</h4></div>', ['one', 'two']],
  ['twenty lines', `<div id="words">${Array.from({ length: 20 }, (_, i) => `<div>row ${i + 1}</div>`).join('')}</div>`, Array.from({ length: 20 }, (_, i) => `row ${i + 1}`)]
];
const LANDS = [
  ['a plain line', 'moss lark fern', '', '', '\n\n'],
  ['bold words', '**moss lark fern**', '**', '**', '\n\n'],
  ['a list', '- moss lark fern', '- ', '', '\n']
];
for (const [what, html, lines] of BROUGHT)
  for (const [where, md, before, after, gap] of what === 'two lines' ? LANDS : LANDS.slice(0, 1))
    CASES.push([
      `${what} dragged in from another page into ${where} stay lines`,
      async (browser, user) => {
        const rows = `moss lark${lines.join('\n')}q fern`.split('\n');
        const page = await edit(browser, user, false, md, async ({ page }) => {
          const was = await wordsIn(page);
          await otherPage(page, html);
          await dragIn(page, 'lark');
          await page.locator(INK).evaluate((el) => el.focus({ preventScroll: true }));
          const put = await wordsIn(page);
          await page.keyboard.press(UNDO);
          const undone = await wordsIn(page);
          expect(undone === was, `one undo leaves ${undone}`);
          await page.keyboard.press(REDO);
          const redone = await wordsIn(page);
          expect(redone === put, `the redo leaves ${redone}`);
          await page.keyboard.type('q');
          const shown = (await shownLines(page)).replace(/\|+/g, '|');
          expect(shown === rows.join('|'), `the box shows ${JSON.stringify(shown)}`);
          return rows.map((row) => `${before}${row}${after}`).join(gap);
        });
        const seen = page.split(/<\/(?:p|li)>/).map((row) => typedIn(row).trim()).filter(Boolean).join('|');
        expect(seen === rows.join('|'), `the page has ${page}`);
      }
    ]);

const rowsShown = (page) =>
  page.locator(INK).evaluate((el) =>
    [...el.querySelectorAll('p,li,h2,h3,blockquote')]
      .map((line) => line.innerHTML.replace(/<br>((?:<\/\w+>)*)$/, '$1').replace(/<br>/g, '/').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/\u200b/g, ''))
      .join('|')
  );
const REPLACED = [
  ['a word typed', ['NEW'], 'NEW dog'],
  ['backspace', ['Backspace'], ' dog'],
  ['delete', ['Delete'], ' dog'],
  ['a cut', ['ControlOrMeta+x'], ' dog'],
  ['a line pasted', [{ paste: 'NEW' }], 'NEW dog'],
  ['two lines pasted', [{ paste: 'NEW\nNEX' }], 'NEW|NEX dog'],
  ['three lines pasted', [{ paste: 'NEW\nNEX\nNEY' }], 'NEW|NEX|NEY dog'],
  ['a composed word', [{ compose: JAPANESE }], '日本 dog'],
  ['a composed word given up', [{ compose: [...JAPANESE, ''] }], ' dog']
];
const BELOW = [
  ['plain words', (w) => w, (w) => w],
  ['bold words', (w) => `**${w}**`, (w) => `<strong>${w}</strong>`],
  ['large words', (w) => `{lg|${w}}`, (w) => `<span data-size="lg">${w}</span>`]
];
const replaceIn = async (page, acts) => {
  for (const act of acts) {
    if (act.paste) await pasteWords(page, act.paste);
    else if (act.compose) await composeBreak({ page }, act.compose);
    else await presses(page, ...(act === 'NEW' ? act : [act]));
  }
};
const pressUntil = async (page, key, want) => {
  for (let i = 0; i < 8 && (await wordsIn(page)) !== want; i += 1) await page.keyboard.press(key);
};
const pickBelow = async ({ page, caret }, word) => {
  await caret(word, 0);
  await presses(page, ...Array(13).fill('Shift+ArrowRight'));
};
for (const phone of [false, true])
  for (const [what, mark, tag] of phone ? BELOW.slice(0, 1) : BELOW)
    for (const [how, acts, left] of what === 'plain words' ? REPLACED : REPLACED.filter(([name]) => ['backspace', 'a line pasted', 'two lines pasted'].includes(name))) {
      if (acts[0].compose && ENGINE !== 'chromium') continue;
      CASES.push([
        `${phone ? 'phone' : 'desktop'}: ${how} over ${what} from behind a line break into the next line keeps the break`,
        async (browser, user) => {
          const typed = (left.startsWith(' ') ? `q${left}` : left.replace(' dog', 'q dog')).split('|');
          const page = await edit(browser, user, phone, `one\n${mark('two cat')}\n\n${mark('three dog')}`, async (box) => {
            await pickBelow(box, 'two');
            const [was, picked] = [await wordsIn(box.page), await selected(box.page)];
            expect(picked === 'two cat three', `picked ${picked}`);
            await replaceIn(box.page, acts);
            const [now, rows] = [await wordsIn(box.page), await rowsShown(box.page)];
            expect(rows === `one/${left}`, `the box shows ${rows}`);
            await pressUntil(box.page, UNDO, was);
            expect((await wordsIn(box.page)) === was, `undo leaves ${await wordsIn(box.page)}`);
            expect((await selected(box.page)) === picked, `undo picks ${await selected(box.page)}`);
            await pressUntil(box.page, REDO, now);
            expect((await rowsShown(box.page)) === rows, `redo leaves ${await wordsIn(box.page)}`);
            await box.page.keyboard.type('q');
            expect((await rowsShown(box.page)) === `one/${typed.join('|')}`, `a letter typed then: ${await rowsShown(box.page)}`);
            return `one\n${typed.map(mark).join('\n\n')}`;
          });
          const want = `<p>one<br>${typed.map(tag).join('</p><p>')}</p>`;
          expect(page.replace(/\n/g, '') === want, `the page has ${page}, not ${want}`);
        }
      ]);
    }
for (const [how, acts, left] of [REPLACED[0], REPLACED[1], REPLACED[4], REPLACED[5]])
  CASES.push([
    `${how} twice from behind a line break into the next line keeps both breaks`,
    async (browser, user) =>
      void (await edit(browser, user, false, 'one\ntwo cat\n\nthree dog\nlast\n\n> red\n> six cat\n\nseven dog', async (box) => {
        const was = await wordsIn(box.page);
        await pickBelow(box, 'two');
        await replaceIn(box.page, acts);
        await pickBelow(box, 'six');
        await replaceIn(box.page, acts);
        const [now, rows] = [await wordsIn(box.page), await rowsShown(box.page)];
        expect(rows === `one/${left}|last|red/${left}`, `the box shows ${rows}`);
        await pressUntil(box.page, UNDO, was);
        expect((await wordsIn(box.page)) === was, `undo leaves ${await wordsIn(box.page)}`);
        await pressUntil(box.page, REDO, now);
        expect((await rowsShown(box.page)) === rows, `redo leaves ${await wordsIn(box.page)}`);
        const kept = left.trim().split('|');
        return `one\n${kept.join('\n\n')}\n\nlast\n\n> red\n> ${kept.join('\n\n> ')}`;
      }))
  ]);
for (const [how, acts, left] of [REPLACED[0], REPLACED[1], REPLACED[4], REPLACED[5]])
  CASES.push([
    `${how} over words from behind a line break just made after bold words keeps the break`,
    async (browser, user) =>
      void (await edit(browser, user, false, '**one**\ntwo cat\n\nthree dog', async (box) => {
        await box.caret('one');
        await presses(box.page, 'Shift+Enter', 'a', 'b', 'o');
        const made = await rowsShown(box.page);
        expect(/^one[/|]abo\/two cat\|three dog$/.test(made), `the break made: ${made}`);
        const bold = await box.page.locator(INK).evaluate((el) => [...el.querySelectorAll('b,strong')].some((mark) => mark.textContent.includes('abo')));
        await pickBelow(box, 'two');
        await replaceIn(box.page, acts);
        const want = made.replace('two cat|three dog', left);
        expect((await rowsShown(box.page)) === want, `the box shows ${await rowsShown(box.page)}`);
        return want.replace(bold ? /one|abo/g : /one/, '**$&**').replace('/ ', '/').replaceAll('|', '\n\n').replaceAll('/', '\n');
      }))
  ]);

const ENDS_IN_BREAK = [
  ['bold words into plain ones', '**two cat**', 'three dog', ['**NEW**', 'NEX', 'q dog'], ['<strong>NEW</strong>', 'NEX', 'q dog']],
  ['plain words into bold ones', 'two cat', '**three dog**', ['NEW', '**NEX**', '**q dog**'], ['NEW', '<strong>NEX</strong>', '<strong>q dog</strong>']],
  ['plain words into large ones', 'two cat', '{lg|three dog}', ['NEW', '{lg|NEX}', '{lg|q dog}'], ['NEW', '<span data-size="lg">NEX</span>', '<span data-size="lg">q dog</span>']],
  ['bold words up to a link', '**two cat**', 'three [dog](https://x.example/a)', ['**NEW**', 'NEX', 'q [dog](https://x.example/a)'], ['<strong>NEW</strong>', 'NEX', 'q <a href="https://x.example/a">dog</a>']]
];
for (const phone of [false, true])
  for (const [what, first, last, mds, htmls] of phone ? ENDS_IN_BREAK.slice(0, 1) : ENDS_IN_BREAK)
    for (const lines of [1, 2])
      CASES.push([
        `${phone ? 'phone' : 'desktop'}: ${lines === 1 ? 'a line' : 'two lines'} and a line break pasted over ${what} from behind a line break keep the space for the next letter`,
        async (browser, user) => {
          const only = (rows) => rows.filter((_, i) => i !== 1 || lines === 2);
          const page = await edit(browser, user, phone, `one\n${first}\n\n${last}`, async (box) => {
            await pickBelow(box, 'two');
            const [was, picked] = [await wordsIn(box.page), await selected(box.page)];
            expect(picked === 'two cat three', `picked ${picked}`);
            await pasteWords(box.page, lines === 1 ? 'NEW\n' : 'NEW\nNEX\n');
            const [now, rows] = [await wordsIn(box.page), await rowsShown(box.page)];
            await pressUntil(box.page, UNDO, was);
            expect((await wordsIn(box.page)) === was, `undo leaves ${await wordsIn(box.page)}`);
            expect((await selected(box.page)) === picked, `undo picks ${await selected(box.page)}`);
            await pressUntil(box.page, REDO, now);
            expect((await rowsShown(box.page)) === rows, `redo leaves ${await wordsIn(box.page)}`);
            await box.page.keyboard.type('q');
            const typed = await rowsShown(box.page);
            expect(typed === `one/${only(['NEW', 'NEX', 'q dog']).join('|')}`, `a letter typed then: ${typed}`);
            return `one\n${only(mds).join('\n\n')}`;
          });
          const want = `<p>one<br>${only(htmls).join('</p><p>')}</p>`;
          expect(page.replace(/\n/g, '') === want, `the page has ${page}, not ${want}`);
        }
      ]);

const LINKED = '[fig](https://x.example/a)';
const ALL_WAYS = ['a word typed', 'backspace', 'delete', 'a line pasted', 'two lines pasted'];
const LINK_ENDS = [
  ['a link', `one\ntwo\n\n${LINKED} dog\nelm`, 7, 'two fig', ALL_WAYS],
  ['a bold link', `one\ntwo\n\n**${LINKED}** dog\nelm`, 7, 'two fig', ['a word typed', 'delete']],
  ['a link behind a word', `one\ntwo\n\nsix ${LINKED} dog\nelm`, 11, 'two six fig', ['a word typed', 'delete']],
  ['a quoted link', `> one\n> two\n\n> ${LINKED} dog\n> elm`, 7, 'two fig', ['a word typed', 'delete', 'two lines pasted']]
];
for (const [what, md, count, words, ways] of LINK_ENDS)
  for (const [how, acts, left] of REPLACED.filter(([name]) => ways.includes(name)))
    CASES.push([
      `${how} over words from behind a line break to the end of ${what} leaves the rest of its line there once`,
      async (browser, user) => {
        const quote = md.startsWith('>');
        const typed = (left.startsWith(' ') ? `q${left}` : left.replace(' dog', 'q dog')).split('|');
        const page = await edit(browser, user, false, md, async (box) => {
          await box.caret('two', 0);
          await presses(box.page, ...Array(count).fill('Shift+ArrowRight'));
          const [was, picked] = [await wordsIn(box.page), await selected(box.page)];
          expect(picked === words, `picked ${picked}`);
          await replaceIn(box.page, acts);
          const [now, rows] = [await wordsIn(box.page), await rowsShown(box.page)];
          expect(rows === `one/${left}|elm`, `the box shows ${rows}`);
          await pressUntil(box.page, UNDO, was);
          expect((await wordsIn(box.page)) === was, `undo leaves ${await wordsIn(box.page)}`);
          expect((await selected(box.page)) === picked, `undo picks ${await selected(box.page)}`);
          await pressUntil(box.page, REDO, now);
          expect((await rowsShown(box.page)) === rows, `redo leaves ${await wordsIn(box.page)}`);
          await box.page.keyboard.type('q');
          const lines = `one\n${typed.join('\n\n')}\n\nelm`;
          return quote ? lines.replace(/^/gm, '> ').replace(/^> $/gm, '') : lines;
        });
        const rows = page.replace(/\n/g, '').replace(/<[^>]*>/g, ' ').replace(/ +/g, ' ').trim();
        expect(rows === `one ${typed.join(' ')} elm`, `the page has ${page}`);
      }
    ]);
const ROW_LEFT = `one\ntwo\nivy [cat](https://x.example/a)\n\nelm dog\nsix ${LINKED}\n\nend`;
for (const [how, acts] of REPLACED.filter(([, , left]) => left === ' dog'))
  for (const again of [false, true]) {
    if (acts[0].compose && ENGINE !== 'chromium') continue;
    CASES.push([
      `${how} over words from behind a line break to a link that ends its line${again ? ', undone and redone,' : ''} leaves the caret in the row it empties`,
      async (browser, user) => {
        const page = await edit(browser, user, false, ROW_LEFT, async (box) => {
          await box.caret('two', 0);
          await presses(box.page, ...Array(27).fill('Shift+ArrowRight'));
          const [was, picked] = [await wordsIn(box.page), await selected(box.page)];
          expect(picked === 'two ivy cat elm dog six fig', `picked ${picked}`);
          await replaceIn(box.page, acts);
          const now = await wordsIn(box.page);
          if (again) {
            await pressUntil(box.page, UNDO, was);
            expect((await wordsIn(box.page)) === was, `undo leaves ${await wordsIn(box.page)}`);
            expect((await selected(box.page)) === picked, `undo picks ${await selected(box.page)}`);
            await pressUntil(box.page, REDO, now);
            expect((await wordsIn(box.page)) === now, `redo leaves ${await wordsIn(box.page)}`);
          }
          await box.page.keyboard.type('q');
          expect((await rowsShown(box.page)) === 'one/q|end', `a letter typed then: ${await rowsShown(box.page)}`);
          return 'one\nq\n\nend';
        });
        expect(page.replace(/\n/g, '') === '<p>one<br>q</p><p>end</p>', `the page has ${page}`);
      }
    ]);
  }

const nearlyFull = (head, free) => `${head}${'xxxx xxxx'.repeat(1200).slice(0, 10000 - free - head.length - 1)}x`;
const CUT_TO_FIT = '\nwarm wet end of summer days\n[https://x.example/a]!';
for (const phone of [false, true])
  for (const key of ['Backspace', 'Alt+Backspace'])
    CASES.push([
      `${phone ? 'phone' : 'desktop'}: letters deleted over a line break with ${key.toLowerCase()} come back with undo after a paste with a link was cut to fit`,
      async (browser, user) => {
        const full = nearlyFull('**elm**\nqq', 24);
        await edit(browser, user, phone, full, async ({ page, caret }) => {
          const was = await rowsShown(page);
          await caret('elm', 1);
          await presses(page, ...Array(5).fill('Shift+ArrowRight'), key);
          const left = await rowsShown(page);
          expect(left.startsWith('exxxx'), `the delete leaves ${left.slice(0, 20)}`);
          await pasteWords(page, CUT_TO_FIT);
          const put = await rowsShown(page);
          expect(put.startsWith('e|warm wet') && !put.includes('example/a]!'), `the paste leaves ${put.slice(0, 60)}`);
          for (let i = 0; i < 12 && (await rowsShown(page)) !== was; i += 1) await page.keyboard.press(UNDO);
          const undone = await rowsShown(page);
          expect(undone === was, `undo leaves ${JSON.stringify(undone.slice(0, 20))}, not ${JSON.stringify(was.slice(0, 20))}`);
          return full;
        });
      }
    ]);

(async () => {
  const browser = await playwright[ENGINE].launch();
  const todo = CASES.filter(([name], i) => ONLY.test(name) && i % PARTS === PART - 1);
  let failed = 0;
  const lane = async (_, i) => {
    const users = [];
    for (let n = 0; n < ACCOUNTS; n += 1) users.push(await join(browser, `${i}${n}`));
    for (let next = todo.shift(), turn = 0; next; next = todo.shift(), turn += 1) {
      const [name, run] = next;
      const user = users[turn % ACCOUNTS];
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
