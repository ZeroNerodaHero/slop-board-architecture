const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const LANES = Number(process.env.LANES || 2);
const CHANNEL = process.env.CHANNEL;
const FONTS = { geist: /^"?Geist Variable/, mono: /^ui-monospace/, serif: /^ui-serif/, display: /^"?Geist Variable/ };
const UNITS = [[0x1f54a, 0x1f385], [0x1f1e6, 0x7d5], [0x1f336, 0x20], [0x1f34b, 0x1f3ff], [0x1f54a, 0x2197], [0x1f54a, 0x2665], [0x1f54a, 0x1f385, 0x2764], [0x1f54a, 0x2764], [0x1f54a, 0x1f385, 0x2197]].map((codes) => String.fromCodePoint(...codes));
const WORDS = 'Ordinary words 123, français, русский, 日本語 ';
const GRID = 'div:has(> div > [data-kind])';
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};

const rowOf = (unit, n = 40) => unit.repeat(n);
const block = (id, kind, font, row, extra = {}) => ({ id, kind, row, col: 1, w: 16, h: 4, font, title: '', md: '', sub: '', href: '', items: [], pad: 8, align: 'left', fill: 'none', ink: '', tint: '', edge: '', accent: '', from: '', to: '', file: 0, bg: 0, ...extra });

function blocksOf(font, unit, at = 0) {
  const row = rowOf(unit);
  const title = `Title ${row}`;
  const md = `${WORDS}${row}\n\n# Heading\n\n- **bold** *slanted*\n\n> quote`;
  const items = [{ label: `Label ${row}`, href: 'https://example.com', file: 0 }];
  const kinds = [
    ['heading', { title, sub: `Sub ${row}` }],
    ['text', { title, md }],
    ['panel', { title, md }],
    ['quote', { md, sub: `Sub ${row}` }],
    ['gallery', { items }],
    ['buttons', { items }],
    ['schedule', { days: Array(7).fill(`Day ${row}`) }],
    ['divider', { title: `Line ${row}` }]
  ];
  return kinds.map(([kind, extra], i) => block(`b${at}-${i}`, kind, font, 1 + (at * kinds.length + i) * 4, extra));
}

async function open(browser, blocks) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 1000 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const socials = { layout: 'row', size: 'medium', links: [] };
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt|u)\//, (route) => {
    const p = new URL(route.request().url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    if (p === '/api/me') return json({ id: null, name: null, renamed_at: null });
    if (p.endsWith('/about-blocks')) return json({ cols: 16, pcols: 3, followers: 3, joined: null, avatar: null, socials, blocks });
    if (p === '/api/users/fo3') return json({ name: 'fo3', bio: 'x', verified: true, oauth_verified: false, avatar: null, presence: 'online', followers: 3, joined_at: '2026-12-02T00:00:00Z', badge: null, socials });
    if (p === '/api/groups' || p === '/api/news') return json([]);
    return json({ error: 'none' }, 404);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  await page.goto(`${BASE}/profile/fo3`, { waitUntil: 'commit' });
  await page.locator('h2, h3').filter({ hasText: /^Title/ }).first().waitFor();
  await page.waitForLoadState('networkidle');
  await page.evaluate(async () => {
    const still = document.createElement('style');
    still.textContent = '* { content-visibility: visible !important; caret-color: transparent !important; }';
    document.head.append(still);
    await document.fonts.ready;
  });
  await page.waitForTimeout(400);
  return { context, page };
}

async function steady(page, root) {
  let last = '';
  for (let still = 0; still < 6; await page.waitForTimeout(100)) {
    const now = JSON.stringify(await page.evaluate((root) => document.querySelector(root)?.getBoundingClientRect(), root));
    still = now && now === last ? still + 1 : 0;
    last = now;
  }
}

const fontsOf = (page, root) =>
  page.evaluate((root) => {
    const all = [];
    const walk = document.createTreeWalker(document.querySelector(root), NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) if (walk.currentNode.data.trim()) all.push([walk.currentNode.data.trim().slice(0, 9), getComputedStyle(walk.currentNode.parentElement).fontFamily]);
    return all;
  }, root);

const unnamed = (page) =>
  page.evaluate(() => {
    let named = 0;
    for (const el of document.querySelectorAll('[class*="font-family:"]')) {
      named += 1;
      el.className = el.className.split(/\s+/).filter((name) => !name.includes('font-family:')).join(' ');
    }
    return named;
  });

async function same(page, root, what, least) {
  const shoot = async () => {
    await page.evaluate(async (root) => {
      const box = document.querySelector(root);
      const frame = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      box.style.visibility = 'hidden';
      await frame();
      box.style.visibility = '';
      await frame();
    }, root);
    return page.locator(root).screenshot();
  };
  const before = { fonts: await fontsOf(page, root), shot: await shoot() };
  const named = await unnamed(page);
  const after = { fonts: await fontsOf(page, root), shot: await shoot() };
  if (least) expect(named >= least, `${what}: only ${named} texts name the font of their signs`);
  const wrong = before.fonts.map(([text, font], i) => [text, font.replace(/"?(Wide )?Signs"?, /, ''), after.fonts[i][1]]).filter(([, now, own]) => now !== own);
  expect(!wrong.length, `${what}: ${wrong.length} of ${before.fonts.length} texts have another font: ${wrong.slice(0, 2).map((one) => one.join(' | ')).join('; ')}`);
  const apart = await page.evaluate(
    async (shots) => {
      const [a, b] = await Promise.all(
        shots.map(async (shot) => {
          const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${shot}`)).blob());
          const pen = new OffscreenCanvas(picture.width, picture.height).getContext('2d');
          pen.drawImage(picture, 0, 0);
          return pen.getImageData(0, 0, picture.width, picture.height);
        })
      );
      if (a.width !== b.width || a.height !== b.height) return -1;
      let count = 0;
      for (let i = 0; i < a.data.length; i += 4) if (a.data[i] !== b.data[i] || a.data[i + 1] !== b.data[i + 1] || a.data[i + 2] !== b.data[i + 2]) count += 1;
      return count;
    },
    [before.shot.toString('base64'), after.shot.toString('base64')]
  );
  expect(apart === 0, `${what}: ${apart} pixels differ`);
  return after.fonts;
}

const CASES = {
  ...Object.fromEntries(
    Object.entries(FONTS).map(([font, first]) => [
      `a ${font} block keeps its font in every kind of block`,
      async (browser, engine) => {
        const at = await open(browser, UNITS.flatMap((unit, i) => blocksOf(font, unit, i)));
        await steady(at.page, GRID);
        const fonts = await same(at.page, GRID, font, engine === 'chromium' ? 50 : 0);
        const texts = fonts.filter(([text]) => /^(Title|Ordinary|Heading|Label|Day|Sub)/.test(text));
        expect(texts.length >= 50 && texts.every(([, own]) => first.test(own)), `${font}: ${texts.length} texts, ${texts.find(([, own]) => !first.test(own))}`);
        await at.context.close();
      }
    ])
  ),
  'a font inside another font keeps its own': async (browser, engine) => {
    if (engine !== 'chromium') return;
    const at = await open(browser, blocksOf('geist', UNITS[0]));
    await at.page.evaluate((text) => {
      const face = [...document.querySelectorAll('span[class*="font-family:"]')].find((el) => el.textContent.startsWith('Title')).className;
      const box = document.createElement('div');
      box.setAttribute('data-under-test', '');
      box.className = 'fixed left-0 top-0 z-50 w-[900px] bg-background text-sm text-textPrimary';
      const FACES = ['font-sans', 'font-code', 'font-mono', 'font-serif'];
      const put = (tag, className, parent) => parent.appendChild(Object.assign(document.createElement(tag), { className }));
      for (const outer of FACES)
        for (const inner of FACES) {
          put('span', face, put('div', inner, put('div', outer, box))).append(text);
          const named = put('div', face, put('div', outer, box));
          named.append(text);
          put('code', inner, named).append(text);
        }
      for (const tag of ['button', 'code', 'kbd', 'pre']) for (const outer of FACES) put('span', face, put(tag, '', put('div', outer, box))).append(text);
      for (const outer of FACES) {
        const named = put('div', face, put('div', outer, box));
        for (const tag of ['button', 'code', 'kbd', 'pre']) put(tag, '', named).append(text);
      }
      document.body.append(box);
    }, `Words 12 ${rowOf(UNITS[0], 20)}`);
    await at.page.waitForTimeout(200);
    await same(at.page, '[data-under-test]', 'nested', 60);
    await at.context.close();
  }
};

(async () => {
  let failed = 0;
  let ran = 0;
  await Promise.all(
    ENGINES.map(async (engine) => {
      const browser = await playwright[engine].launch(CHANNEL && engine === 'chromium' ? { channel: CHANNEL } : {});
      const names = Object.keys(CASES).filter((name) => new RegExp(process.env.ONLY || '').test(name));
      const lane = async () => {
        for (let name = names.shift(); name; name = names.shift()) {
          ran += 1;
          try {
            await CASES[name](browser, engine);
            console.log(`ok   ${engine} ${name}`);
          } catch (err) {
            failed += 1;
            console.log(`FAIL ${engine} ${name}: ${String(err.message).split('\n')[0]}`);
          }
        }
      };
      await Promise.all(Array.from({ length: LANES }, lane));
      await browser.close();
    })
  );
  console.log(`${ran - failed} of ${ran} passed`);
  process.exit(failed ? 1 : 0);
})();
