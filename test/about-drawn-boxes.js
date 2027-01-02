const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 4);
const ROUNDS = Number(process.env.ROUNDS || 1);
const SLOW_MS = 60000;
const QUIET_MS = 1200;
const COLS = 16;
const SAVED_H = 3;
const NARROW = { chromium: 768, webkit: process.platform === 'darwin' ? 768 : 774 };
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const until = async (ready, what) => {
  for (const end = Date.now() + SLOW_MS; Date.now() < end; await wait(50)) if (await ready()) return;
  throw new Error(`never: ${what}`);
};

const lines = (n) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n');
const block = (name, col, row, w, h, md) => ({
  id: `blk${name.padStart(8, '0')}`, kind: 'text', col, row, w, h, phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '',
  font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', md, file: 0, bg: 0
});
const nameOf = (id) => ['tall', 'side', 'small'].find((name) => id.endsWith(`0${name}`)) || 'new';
const TALL = block('tall', 1, 1, 6, SAVED_H, lines(7));
const SIDE = block('side', 11, 1, 6, SAVED_H, lines(8));
const SMALL = block('small', 1, 14, 6, 2, 'small');
const WIDE = block('tall', 1, 1, COLS, SAVED_H, lines(7));
const PAGE = [TALL, SIDE, SMALL];
const GROUND = 7;
const GROUND_PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="80"><rect width="160" height="80" fill="#2c6e49"/><circle cx="50" cy="40" r="26" fill="#d68c45"/></svg>';
const onGround = (ground) => [TALL, SIDE].map((b) => ({ ...b, ...ground }));
const LONG = 'A rather long heading that needs two or three lines to fit in here and then some';
const HEADING_ROOMS = Array.from({ length: 15 }, (_, i) => 6 + Math.floor(i / 2));
const headingRow = (line) => 1 + HEADING_ROOMS.slice(0, line).reduce((a, b) => a + b, 0);
const HEADINGS = Array.from({ length: 60 }, (_, i) => ({ ...block(`h${i}`, 1 + (i % 4) * 4, headingRow(Math.floor(i / 4)), 4, 2, ''), kind: 'heading', title: LONG.slice(0, 20 + i) }));
const WORDS = 'I draw small comics about my cat and the garden, and most weeks I post a new one here.';
const ROW = (widths) => [...widths.map((w, i) => block(`r${i}`, 1 + widths.slice(0, i).reduce((a, b) => a + b, 0), 1, w, 4, WORDS)), block('foot', 1, 9, 8, 2, 'thanks for reading')];
const BREAD = 'On weekends I bake bread and sell it at the small market by the river. Come early, because the rye loaves are gone before ten most days.';
const TALL_WORDS = {
  'a list': { md: Array.from({ length: 7 }, (_, i) => `- thing number ${i}`).join('\n') },
  'a very large text': { md: `{xl|${BREAD.slice(0, 120)}}` },
  'a text with a wide margin': { md: BREAD.slice(0, 120), pad: 48 },
  'a chinese text': { md: '漢字かなはい、今日は猫と庭の絵を描きました。'.repeat(5) }
};
const HILLS = 'we close for two weeks and visit my sister in the hills, where the snow stays until March. Write to me when you want a loaf set aside, or just stop by and say hello to the cat. I draw small comics about';
const COMICS = `I post a new one here. ${BREAD} In winter ${HILLS}`;
const SHOP = 'my cat and the garden and the little shop by the river where I sell bread every friday until ten, and soup in winter, and lemon cake when the garden is full of flowers, and small comics about the hill behind the old mill';
const linked = (label) => `[${label}](https://example.com/shop)`;
const shopList = (letters) => ['bread', 'soup', 'cake'].map((sold) => `- ${linked(`{2xl|${sold} ${SHOP.slice(0, letters).trim()}}`)}`).join('\n');
const PRESSED_WORDS = [
  ['a large link', 640, 125, { md: linked(`{2xl|${SHOP.slice(0, 64).trim()}}`) }],
  ['a longer large link', 1100, 125, { md: linked(`{2xl|${SHOP.slice(0, 124).trim()}}`) }],
  ['a bold and large link', 640, 100, { md: linked(`**{2xl|${SHOP.slice(0, 112).trim()}}**`) }],
  ['a longer bold and large link', 1280, 125, { md: linked(`**{2xl|${SHOP.slice(0, 202).trim()}}**`) }],
  ['a list of large links', 700, 100, { md: shopList(28) }],
  ['a list of large links', 1180, 125, { md: shopList(28) }],
  ['a heading over a long text', 900, 125, { md: `### the hills, where\n${HILLS}` }],
  ['a long plain text', 900, 125, { md: `my cat and the garden, and most weeks ${COMICS.slice(0, 225)}` }],
  ['a list of long lines', 900, 125, { md: '- rye loaves are gone before\n- On weekends I bake\n- and sell it at the small market by the river.\n- In winter we close for two\n- rye loaves are gone before ten most days.' }],
  ['two paragraphs', 900, 125, { md: `In winter ${HILLS.slice(0, 49)}\n\nbefore ten most days. In winter ${HILLS.slice(0, 83)}` }],
  ['a very large text', 700, 125, { md: '{xl|I draw small comics about my cat and the garden, and most weeks I post a new one here. On weekends I}' }],
  ['a heading over a short text', 1024, 125, { md: `# Bread and other news\n${WORDS} ${BREAD.slice(0, 23)}` }],
  ['a very long plain text', 700, 100, { md: COMICS }],
  ['a text with a margin of 16', 600, 100, { md: BREAD, pad: 16 }],
  ['a word in 33 nested sizes', 1060, 125, { md: `${'{xl|'.repeat(33)}cat${'}'.repeat(33)}` }],
  ['a very long plain text from the large grid', 700, 100, { md: COMICS }, 32]
];
const LARGE_ROWS = 11;
const longPage = async (rowsOf) => {
  const large = { md: `{2xl|${SHOP.slice(0, 92).trim()}}` };
  const plain = { md: BREAD.slice(0, 112).trim() };
  const rows = Array.from({ length: LARGE_ROWS + 1 }, (_, i) => (i === 5 ? plain : large));
  const heights = new Map([[large, await rowsOf(large)], [plain, await rowsOf(plain)]]);
  let row = 1;
  return rows.flatMap((words, i) => {
    const h = heights.get(words);
    row += h;
    return [5, 5, 6].map((w, j) => ({ ...block(`l${i}x${j}`, 1 + [0, 5, 10][j], row - h, w, h, 'a few words'), ...(words === large || j === 1 ? words : {}) }));
  });
};
const thingsOf = (count) => Array.from({ length: count }, (_, i) => `- thing number ${i + 1}`).join('\n');
const CUT_LISTS = [
  [15, 8, 800, 100],
  [15, 8, 600, 125],
  [10, 5, 600, 100],
  [10, 5, 800, 100],
  [10, 5, 900, 125]
];
const PANELS = ROW([3, 5, 3, 5]).map((b, i) => (i % 2 ? { ...b, h: 5, kind: 'panel', file: 7, title: i === 1 ? 'illustrations' : 'announcements' } : b));
const FULL_PAGE = '1,1,9,5 12,1,5,5 3,6,3,13 6,6,4,13 10,6,7,13 1,19,14,3 1,22,16,11 1,33,5,15 9,33,2,15 11,33,3,15 14,33,3,15 1,48,7,7 8,48,9,7 1,55,6,12 8,55,4,12 12,55,4,12 4,67,7,17 11,67,3,17 14,67,2,17 16,67,1,17 1,84,16,4 1,88,10,10 11,88,2,10 13,88,4,10 4,98,4,14 8,98,4,14 12,98,1,14 13,98,1,14 14,98,3,14 1,112,6,15 9,112,5,15 14,112,2,15 16,112,1,15 1,127,3,14 4,127,3,14 7,127,3,14 10,127,4,14 1,141,16,9 1,150,16,1 1,151,3,10 4,151,1,10 5,151,2,10 7,151,5,10 12,151,5,10'
  .split(' ')
  .map((at, i) => block(`f${i}`, ...at.split(',').map(Number), `block ${i}`));
const THIN_LIST = '- Won garden moss ann garden moss\n- elm garden';
const thin = (w, more = {}) => [{ ...TALL, fill: 'none', md: THIN_LIST, w, h: 2, ...more }, { ...SMALL, row: 60, col: 20 }];
const narrowed = async (at, change, w) => {
  const before = await at.still();
  await change();
  await until(async () => (await at.one('tall')).w === w, `the block is ${w} wide`);
  await at.quiet();
  const now = await at.whole(`from ${before[0].w} to ${w} columns`);
  const { h } = at.api.saves.at(-1).find((b) => nameOf(b.id) === 'tall');
  return { drawn: now.find((b) => nameOf(b.id) === 'tall').h, saved: h };
};
const heightKept = async (at, change, w) => {
  const { drawn, saved } = await narrowed(at, change, w);
  expect(drawn === saved, `the block is drawn ${drawn} rows and saved ${saved}`);
};
const FONT_LATE_PX = 0.5;
const numbersIn = (looks) => looks.match(/[\d.]+/g).map(Number);
const alike = (some, others) => {
  const [all, rest] = [numbersIn(some), numbersIn(others)];
  return all.length === rest.length && all.every((px, i) => Math.abs(px - rest[i]) <= FONT_LATE_PX);
};
const LEFT_EARLY = 'Importing a module script failed';
const turned = async (at, go) => {
  const had = at.errors.length;
  await go();
  at.errors = at.errors.filter((error, i) => i < had || !error.includes(LEFT_EARLY));
};
const formsKept = async (at, sized) => {
  const looks = (page) => page.evaluate(() => [...document.querySelectorAll('[data-kind] .about-md')].map((words) => `${words.style.width} ${[words, words.querySelector('[data-size]') ?? words.firstElementChild].map((one) => parseFloat(getComputedStyle(one).fontSize).toFixed(1)).join(' and ')}`).join(', '));
  const opened = async (page) => {
    await page.waitForFunction((count) => [...document.querySelectorAll('[data-kind] .about-md')].filter(({ style }) => style.width && !style.display).length === count, at.blocks.length);
    await wait(500);
  };
  await at.page.waitForLoadState('networkidle');
  await at.page.evaluate(() => localStorage.setItem('settings.textSize', '125'));
  await turned(at, () => at.page.goto(`${BASE}/about-me/billy`, { waitUntil: 'load' }));
  await opened(at.page);
  const large = await looks(at.page);
  await at.page.evaluate(() => {
    window.bare = [];
    const look = () => {
      window.bare.push([...document.querySelectorAll('[data-kind] .about-md')].filter(({ style }) => !style.width).length);
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  const other = await at.context.newPage();
  await other.goto(`${BASE}/about-me/billy`);
  await opened(other);
  await other.evaluate(() => localStorage.setItem('settings.textSize', '100'));
  await other.reload();
  await opened(other);
  const fresh = await looks(other);
  await other.close();
  expect(!sized || !alike(large, fresh), `the words are the same at both sizes: ${fresh.slice(0, 60)}`);
  await until(async () => alike(await looks(at.page), fresh), 'the words look as on a new page');
  const [frames, most] = await at.page.evaluate(() => [window.bare.length, Math.max(...window.bare)]);
  expect(frames > 10, `only ${frames} frames were drawn`);
  expect(most === 0, `${most} of ${at.blocks.length} texts stand without their fitted width for a frame`);
};
const DAY_WORDS = ['geist', 'mono', 'serif', 'display'].flatMap((font, i) => ['{2xl|G}', '{2xl|W}', '{xl|W}', '{xl|m}', '{lg|W}'].map((md, j) => ({ ...block(`d${i}x${j}`, 1 + i * 5 + j, 1, 1, 30, md), kind: 'schedule', fill: 'none', font })));
const TEXT_WORDS = DAY_WORDS.map((b) => ({ ...b, kind: 'text' }));
const wordsFollow = (from, to, settings) => async (at) => {
  const looks = () => at.page.evaluate(() => [...document.querySelectorAll('#about-canvas [data-block] [data-size]')].map((word) => parseFloat(getComputedStyle(word).fontSize)));
  const unlike = (some, others) => some.filter((px, i) => Math.abs(px - others[i]) > FONT_LATE_PX).length;
  const told = (sizes) => sizes.map((px) => px.toFixed(1)).join(' ');
  const opened = async () => {
    await turned(at, () => at.page.goto(`${BASE}/profile/billy`, { waitUntil: 'load' }));
    await at.page.locator('#about-edit:not([disabled])').click();
    await at.still();
    return looks();
  };
  await at.page.waitForLoadState('networkidle');
  await at.page.evaluate((size) => localStorage.setItem('settings.textSize', size), `${from}`);
  const before = await opened();
  if (settings) {
    await at.page.locator('#about-settings').click();
    await at.page.locator('#about-settings-close').waitFor();
  }
  const other = await at.context.newPage();
  await other.goto(`${BASE}/profile/billy`);
  await other.evaluate((size) => localStorage.setItem('settings.textSize', size), `${to}`);
  await other.close();
  await until(async () => (await at.page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))) === (16 * to) / 100, 'the text changes its size');
  await at.still();
  const now = await looks();
  const fresh = await opened();
  expect([before, now, fresh].every(({ length }) => length === at.blocks.length), `${before.length}, ${now.length} and ${fresh.length} of ${at.blocks.length} words are drawn`);
  expect(unlike(before, fresh) > 5, `the words are the same at both sizes: ${told(fresh)}`);
  expect(unlike(now, fresh) === 0, `the words stay ${told(now)}, an editor opened anew has ${told(fresh)}`);
};
const SHORT_WORDS = ['Won', '{2xl|Won}', '{2xl|W} moss', '# Won'].flatMap((md, i) => ['card', 'none'].map((fill, j) => ({ ...block(`one${i}${j}`, 1 + i * 4 + j, 1, 1, 8, md), fill })));
const pageFollows = (from, to) => async (at) => {
  const looks = () =>
    at.page.evaluate(() => [...document.querySelectorAll('[data-kind] .about-md')].map((words) => [words, ...words.querySelectorAll('[data-size], h2')].map((one) => parseFloat(getComputedStyle(one).fontSize).toFixed(1)).join(' and ')).join(', '));
  const shown = () => at.page.locator('[data-kind] .about-md').nth(at.blocks.length - 1).waitFor();
  await at.page.waitForLoadState('networkidle');
  await at.page.evaluate((size) => localStorage.setItem('settings.textSize', size), `${from}`);
  await turned(at, () => at.page.goto(`${BASE}/about-me/billy`, { waitUntil: 'load' }));
  await shown();
  await wait(500);
  const before = await looks();
  const other = await at.context.newPage();
  await other.goto(`${BASE}/about-me/billy`);
  await other.evaluate((size) => localStorage.setItem('settings.textSize', size), `${to}`);
  await other.close();
  await until(async () => (await at.page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))) === (16 * to) / 100, 'the text changes its size');
  await wait(500);
  const now = await looks();
  await turned(at, () => at.page.reload({ waitUntil: 'load' }));
  await shown();
  await wait(500);
  const fresh = await looks();
  expect(!alike(before, fresh), `the words are the same at both sizes: ${fresh}`);
  expect(alike(now, fresh), `the words stay ${now}, a new page has ${fresh}`);
};
const FONT_MS = 4000;
const WIDTHS = [800, 1280, 1920];
const firstSaved = {};
const sameFromEveryWindow = (at, what, saved) => {
  const now = saved.map((b) => [b.col, b.row, b.w, b.h].join('.')).join(' ');
  const first = (firstSaved[`${at.engine} ${what}`] ??= now);
  expect(now === first, `small saves ${now} from this window and ${first} from another`);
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
async function open(browser, engine, { phone, width = 800, blocks = PAGE, guest = false, lateFonts = false, cols = COLS, textSize = 100 }) {
  const { defaultBrowserType, ...device } = playwright.devices[engine === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
  const context = await browser.newContext({ ...(phone ? device : { viewport: { width, height: 1000 } }), serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  if (textSize !== 100) await context.addInitScript((size) => localStorage.setItem('settings.textSize', String(size)), textSize);
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const fonts = { asked: 0 };
  const held = new Promise((done) => (fonts.arrive = done));
  if (lateFonts)
    await context.route(/\.woff2$/, async (route) => {
      fonts.asked += 1;
      await held;
      await route.continue().catch(() => undefined);
    });
  const live = { blocks, cols };
  const api = { saves: [], draft: null, savedAt: 0, grounds: 0 };
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    const whole = (page, changed) => ({ pcols: 3, followers: 3, joined: null, avatar: null, socials: { layout: 'row', size: 'medium', links: [] }, ...page, changed });
    if (p === '/api/me') return guest ? json({ error: 'log in' }, 401) : json({ id: '00000000-0000-0000-0000-000000000001', name: 'billy', renamed_at: null, has_password: true, held: [], oauth_verified: true });
    if (p === '/api/users/billy') return json({ name: 'billy', bio: 'words', verified: true, avatar: null, presence: 'online', followers: 3 });
    if (p === '/api/users/billy/about-blocks' && req.method() === 'PUT') {
      const { blocks: sent, cols } = req.postDataJSON();
      api.draft = { blocks: sent, cols };
      api.saves.push(sent);
      api.savedAt = Date.now();
      return json(whole(api.draft, true));
    }
    if (p === '/api/users/billy/about-blocks/draft') return json(whole(api.draft || live, Boolean(api.draft)));
    if (p === '/api/users/billy/about-blocks/presets') return json([null, null, null]);
    if (p === '/api/users/billy/about-blocks') return json(whole(live, false));
    if (p === `/api/users/billy/about-file/${GROUND}`) {
      api.grounds += 1;
      return route.fulfill({ contentType: 'image/svg+xml', body: GROUND_PICTURE }).catch(() => undefined);
    }
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (['/api/following', '/api/groups', '/api/dms', '/api/boards', '/api/news'].includes(p)) return json([]);
    return json(null, req.method() === 'GET' ? 404 : 403);
  });
  context.setDefaultTimeout(SLOW_MS);
  const page = await context.newPage();
  const at = { page, api, blocks, phone, engine, context, fonts, errors: [] };
  page.on('pageerror', (e) => e.message.includes('access control checks') || at.errors.push(e.message));

  at.look = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('#about-canvas [data-block]')].map((el) => {
        const fit = el.querySelector('[data-fit]');
        const box = fit.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(fit);
        const words = [...range.getClientRects()].filter((r) => r.width && r.height);
        const [row, h] = el.style.gridRow.split(' / span ').map(Number);
        const [col, w] = el.style.gridColumn.split(' / span ').map(Number);
        const r = el.getBoundingClientRect();
        const clips = [...fit.querySelectorAll('*')].filter((x) => getComputedStyle(x).overflowY === 'hidden' && !x.closest('svg, [role="radiogroup"]'));
        const cut = Math.max(0, ...words.map((x) => Math.max(x.bottom - box.bottom, box.top - x.top)), ...clips.map((x) => x.scrollHeight - x.clientHeight));
        return { id: el.dataset.block, col, row, w, h, cut: Math.round(cut), over: fit.scrollHeight - fit.clientHeight, left: r.left, right: r.right, top: r.top, bottom: r.bottom };
      })
    );
  at.still = async () => {
    let was = '';
    let same = 0;
    await until(async () => {
      const now = JSON.stringify((await at.look()).map(({ id, col, row, w, h, cut }) => [id, col, row, w, h, cut]));
      same = now === was ? same + 1 : 0;
      was = now;
      return same >= 5 && was !== '[]';
    }, 'the boxes come to rest');
    return at.look();
  };
  at.one = async (name) => (await at.look()).find((b) => nameOf(b.id) === name);
  at.whole = async (when) => {
    const all = await at.still();
    for (const [i, b] of all.entries()) {
      const name = nameOf(b.id);
      expect(b.cut <= 1 && b.over <= 1, `${when}: ${Math.max(b.cut, b.over)} px of the words of the ${name} block are cut, drawn ${b.h} rows`);
      for (const c of all.slice(i + 1)) {
        const cells = b.col < c.col + c.w && c.col < b.col + b.w && b.row < c.row + c.h && c.row < b.row + b.h;
        const pixels = b.left < c.right - 1 && c.left < b.right - 1 && b.top < c.bottom - 1 && c.top < b.bottom - 1;
        expect(!cells && !pixels, `${when}: the ${name} and ${nameOf(c.id)} blocks lie on top of each other`);
      }
    }
    return all;
  };
  at.shares = async (name) => {
    await at.still();
    return page.evaluate((name) => {
      const fit = document.querySelector(`#about-canvas [data-block$="0${name}"] [data-fit]`);
      const box = fit.getBoundingClientRect();
      const lines = [...fit.querySelectorAll('li')].map((li) => li.getBoundingClientRect());
      const top = lines[0].top;
      return (Math.min(box.bottom, lines.at(-1).bottom) - top) / (lines.at(-1).bottom - top);
    }, name);
  };
  at.pressed = async (size) => {
    await at.quiet();
    const before = api.saves.length;
    await page.locator('#about-settings').click();
    await page.locator(`#about-density-${size}`).click();
    await until(() => api.saves.length > before, `${size} is saved`);
    await page.locator('#about-settings-close').click();
    await page.locator('#about-settings-dialog').waitFor({ state: 'detached' });
    await at.quiet();
    expect(api.saves.length === before + 1, `${size} is saved ${api.saves.length - before} times`);
    const ids = api.saves.at(-1).map((b) => b.id);
    expect(blocks.every((b) => ids.includes(b.id)) && ids.length === blocks.length, `after ${size} ${ids.length} of ${blocks.length} blocks are left`);
    return api.saves.at(-1);
  };
  at.focus = (name) => page.locator(`#about-canvas [data-block$="0${name}"] > [role=button]`).focus();
  at.keys = async (name, ...keys) => {
    await at.focus(name);
    for (const key of keys) await page.keyboard.press(key);
  };
  at.quiet = async () => {
    await wait(QUIET_MS);
    await until(() => Date.now() - api.savedAt > QUIET_MS, 'the saves end');
  };
  at.saved = async (when, changes = {}) => {
    await until(() => api.saves.length > 0, `${when}: the change is saved`);
    await at.quiet();
    const body = api.saves.at(-1);
    for (const was of blocks) {
      const now = body.find((b) => b.id === was.id);
      const name = nameOf(was.id);
      expect(now, `${when}: the ${name} block is gone from the saved page`);
      const want = { ...was, ...changes[name] };
      expect(now.h === want.h, `${when}: the ${name} block is saved ${now.h} rows tall for every visitor, not ${want.h}`);
      for (const key of Object.keys(want)) expect(now[key] === want[key], `${when}: ${key} of the ${name} block is saved as ${now[key]}, not ${want[key]}`);
    }
    return body.filter((b) => !blocks.some((was) => was.id === b.id));
  };
  at.undone = async (when, times = 1) => {
    for (let i = 0; i < times; i += 1) {
      const before = api.saves.length;
      await page.locator('#about-undo').click();
      await until(() => api.saves.length > before, `${when}: the undo is saved`);
    }
    await at.saved(when);
  };
  at.unsaved = async (when) => {
    await at.quiet();
    expect(api.saves.length === 0, `${when}: saved ${api.saves.length} times with nothing changed`);
  };
  at.pitch = () =>
    page.evaluate(
      (cols) => {
        const grid = document.querySelector('#about-canvas');
        const r = grid.getBoundingClientRect();
        const scale = r.width / grid.offsetWidth;
        return { left: r.left, top: r.top, step: ((grid.offsetWidth + parseFloat(getComputedStyle(grid).columnGap)) / cols) * scale };
      },
      COLS
    );
  at.cell = async (col, row) => {
    const { left, top, step } = await at.pitch();
    return [left + (col - 0.55) * step, top + (row - 0.55) * step];
  };
  at.show = async (row) => {
    const [, y] = await at.cell(1, row);
    await page.evaluate((by) => window.scrollBy({ top: by, behavior: 'instant' }), y - (await page.evaluate(() => window.innerHeight)) / 2);
    await at.still();
  };
  at.finger = phone && engine === 'chromium' ? await context.newCDPSession(page) : null;
  at.drag = async (name, cols, rows) => {
    const b = await at.one(name);
    await at.show(b.row + rows / 2);
    const [x, y] = await at.cell(b.col + 1, b.row);
    const [x1, y1] = await at.cell(b.col + 1 + cols, b.row + rows);
    const spot = (n) => [x + ((x1 - x) * n) / 10, y + ((y1 - y) * n) / 10];
    const touch = (type, points) => at.finger.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([px, py]) => ({ x: px, y: py })) });
    const picked = await page.locator(`#about-canvas [data-block$="0${name}"] > [aria-pressed="true"]`).count();
    if (at.finger) {
      await touch('touchStart', [[x, y]]);
      if (picked) await touch('touchMove', [spot(1)]);
    } else {
      await page.mouse.move(x, y);
      await page.mouse.down();
    }
    await page.locator('#about-lifted').waitFor();
    for (let n = 1; n <= 10; n += 1) {
      if (at.finger) await touch('touchMove', [spot(n)]);
      else await page.mouse.move(...spot(n));
      await wait(20);
    }
    if (at.finger) await touch('touchEnd', []);
    else await page.mouse.up();
    await page.locator('#about-lifted').waitFor({ state: 'detached' });
  };
  at.corner = async (name, cols, rows) => {
    await at.focus(name);
    const spot = await page.locator('#about-resize-wh').boundingBox();
    const { step } = await at.pitch();
    const [x, y] = [spot.x + spot.width / 2, spot.y + spot.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + cols * step, y + rows * step, { steps: 5 });
    return () => page.mouse.move(x, y, { steps: 5 });
  };
  at.carry = async (name, cols, rows) => {
    const b = await at.one(name);
    const [col, row] = [b.col + 1, b.row + Math.floor((b.h - 1) / 2)];
    await page.mouse.move(...(await at.cell(col, row)));
    await page.mouse.down();
    await page.locator('#about-lifted').waitFor();
    await page.mouse.move(...(await at.cell(col + cols, row + rows)), { steps: 5 });
  };
  at.unlit = async (when) => expect(await page.locator('#about-undo').isDisabled(), `${when}: undo is lit with nothing changed`);
  at.press = async (x, y) => (phone ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
  at.add = (x, y) => (phone ? holdAt(page, x, y) : page.mouse.click(x, y));
  at.taller = async (...names) => {
    await until(async () => (await Promise.all(names.map(at.one))).every((b) => b && b.h > SAVED_H), `${names.join(' and ')} drawn taller than saved`);
    await at.whole('before anything is pressed');
  };

  await page.goto(`${BASE}/profile/billy`, { waitUntil: lateFonts ? 'commit' : 'load' });
  if (guest) return at;
  await page.locator('#about-edit:not([disabled])').click();
  await page.locator('#about-canvas [data-block]').first().waitFor();
  if (!lateFonts) await page.evaluate(() => document.fonts.ready.then(() => undefined));
  return at;
}

const titlesPast = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-kind="panel"] h3')].map((title) => {
      const words = document.createRange();
      words.selectNodeContents(title);
      return Math.max(0, Math.round(words.getBoundingClientRect().right - title.closest('[data-kind]').getBoundingClientRect().right));
    })
  );

const boxesIn = (page, root) =>
  page.evaluate((where) => [...document.querySelectorAll(`${where} [data-kind]`)].map((el) => `${el.innerText.split('\n')[0]}: column ${el.style.gridColumn || 'full'}, row ${el.style.gridRow || 'stacked'}`).join('; '), root);

const inRow = (mid, h, cols = COLS) => [
  ...[5, 5, 6].map((w, i) => ({ ...block(`r${i}`, 1 + ([0, 5, 10][i] * cols) / COLS, 1, (w * cols) / COLS, h, 'a few words'), ...(i === 1 ? mid : {}) })),
  block('foot', 1, h + 1, cols, 2, 'thanks for reading')
];

const rowsDrawn = async (browser, engine, { mid, ...one }) => {
  const alone = await open(browser, engine, { ...one, blocks: inRow(mid, 1, one.cols).slice(0, 3) });
  try {
    return (await alone.still()).find((b) => b.id.endsWith('0r1')).h;
  } finally {
    await alone.context.close();
  }
};

const CASES = {
  'opened and left alone': {
    run: async (at) => {
      await at.taller('tall', 'side');
      await at.unsaved('left alone');
    }
  },
  'alt and arrow up': {
    run: async (at) => {
      await at.taller('tall', 'side');
      const tall = await at.one('tall');
      for (let i = 0; i < SMALL.row; i += 1) await at.keys('small', 'Alt+ArrowUp');
      await at.whole('after alt and arrow up');
      const row = tall.row + tall.h;
      expect((await at.one('small')).row === row, `the small block stopped at row ${(await at.one('small')).row}, not right under the words at ${row}`);
      await at.saved('after alt and arrow up', { small: { row } });
    }
  },
  'drag onto the words': {
    run: async (at) => {
      await at.taller('tall', 'side');
      await at.drag('small', 0, (await at.one('tall')).h - SMALL.row);
      await at.whole('after a drop on the words');
      await at.unsaved('after a drop on the words');
    }
  },
  'drag to a free place': {
    run: async (at) => {
      await at.taller('tall', 'side');
      await at.drag('tall', 3, 1);
      await at.whole('after a drop');
      await at.saved('after a drop', { tall: { col: 4, row: 2 } });
    }
  },
  'keyboard pick up and drop': {
    run: async (at) => {
      await at.taller('tall', 'side');
      await at.keys('tall', 'm', 'ArrowRight', 'ArrowDown', 'm');
      await at.whole('after a keyboard drop');
      await at.saved('after a keyboard drop', { tall: { col: 2, row: 2 } });
    }
  },
  'keyboard drop onto the words': {
    run: async (at) => {
      await at.taller('tall', 'side');
      const up = SMALL.row - (await at.one('tall')).h;
      await at.keys('small', 'm', ...Array(up).fill('ArrowUp'), 'm');
      await at.whole('after a keyboard drop on the words');
      await at.page.keyboard.press('Escape');
      await at.unsaved('after a keyboard drop on the words');
    }
  },
  duplicate: {
    blocks: [WIDE],
    run: async (at) => {
      await at.taller('tall');
      await at.page.locator('#about-cell-duplicate').click();
      await until(async () => (await at.look()).length === 2, 'duplicate puts a copy on the page');
      await at.whole('after a duplicate');
      const [twin] = await at.saved('after a duplicate');
      expect(twin.h === SAVED_H, `the copy is saved ${twin.h} rows tall for every visitor, not ${SAVED_H}`);
    }
  },
  'add at a cell': {
    run: async (at) => {
      await at.taller('tall', 'side');
      const tall = await at.one('tall');
      await at.show(tall.h);
      await at.add(...(await at.cell(8, tall.h)));
      await at.page.locator('#about-cell-picker #about-pick-text').click();
      await until(async () => (await at.look()).length === PAGE.length + 1, 'a press on a free cell and on text adds a block');
      await at.whole('after adding at a cell');
      const [added] = await at.saved('after adding at a cell');
      expect(added.col === 7 && added.w === 4, `the new block takes columns ${added.col} to ${added.col + added.w - 1}, not the free ones 7 to 10`);
    }
  },
  'add at cells the words grow over': {
    on: 'desktop',
    width: 1280,
    blocks: [TALL, SMALL],
    run: async (at) => {
      await at.whole('at 1280 wide');
      expect((await at.one('tall')).h === SAVED_H, 'the words do not fit at 1280 wide');
      await at.page.mouse.move(...(await at.cell(1, SAVED_H + 1)));
      await at.page.mouse.down();
      await at.page.mouse.move(...(await at.cell(3, SAVED_H + 1)), { steps: 5 });
      await at.page.mouse.up();
      await at.page.locator('#about-cell-picker').waitFor();
      await at.page.setViewportSize({ width: 800, height: 1000 });
      await at.taller('tall');
      await at.page.locator('#about-cell-picker #about-pick-text').click();
      await at.whole('after adding on cells the words grew over');
      await at.unsaved('after adding on cells the words grew over');
    }
  },
  'add under the last words on a phone': {
    on: 'phone',
    blocks: [TALL, SIDE],
    run: async (at) => {
      await at.taller('tall', 'side');
      const end = Math.max(...(await at.look()).map((b) => b.row + b.h));
      await holdAt(at.page, ...(await at.cell(2, end)));
      await at.page.locator('#about-cell-picker #about-pick-text').click();
      await until(async () => (await at.look()).length === 3, 'a hold under the words and a press on text put a block on the page');
      await at.whole('after adding under the words');
      const [added] = await at.saved('after adding under the words');
      expect(added.row === end, `the new block is at row ${added.row}, not right under the words at ${end}`);
    }
  },
  'add under the last words': {
    on: 'desktop',
    blocks: [TALL, SIDE],
    run: async (at) => {
      await at.taller('tall', 'side');
      const end = Math.max(...(await at.look()).map((b) => b.row + b.h));
      await at.show(end);
      await at.press(...(await at.cell(2, end)));
      await at.page.locator('#about-cell-picker #about-pick-text').click();
      await until(async () => (await at.look()).length === 3, 'a press under the last words and on text adds a block');
      await at.whole('after adding under the last words');
      const [added] = await at.saved('after adding under the last words');
      expect(added.row === end, `the new block is at row ${added.row}, not right under the words at ${end}`);
    }
  },
  preview: {
    run: async (at, browser) => {
      await at.taller('tall', 'side');
      if (at.phone) await at.page.locator('#about-more').click();
      await at.page.locator('#about-preview').click();
      await at.page.locator('#about-preview-profile [data-kind]').first().waitFor();
      const guest = await open(browser, at.engine, { phone: at.phone, guest: true });
      try {
        await guest.page.locator('[data-kind]').first().waitFor();
        const [mine, theirs] = [await boxesIn(at.page, '#about-preview-profile'), await boxesIn(guest.page, 'body')];
        expect(theirs.includes('line 1'), `a visitor gets no page: ${theirs}`);
        expect(mine === theirs, `the preview shows ${mine}, a visitor gets ${theirs}`);
      } finally {
        await guest.context.close();
      }
      await at.unsaved('after a preview');
    }
  },
  'words on a colour': {
    blocks: onGround({ fill: 'accent' }),
    run: async (at) => {
      await at.taller('tall', 'side');
      await at.whole('on a coloured block');
      await at.unsaved('on a coloured block');
    }
  },
  'words on a picture': {
    blocks: onGround({ fill: 'image', bg: GROUND }),
    run: async (at) => {
      await at.taller('tall', 'side');
      const grounds = await at.page.evaluate(() => [...document.querySelectorAll('#about-canvas [data-fit] *')].filter((el) => getComputedStyle(el).backgroundImage.includes('/about-file/')).length);
      expect(grounds === 2, `${grounds} of 2 blocks stand on a picture`);
      await until(() => at.api.grounds > 0, 'the picture is asked for');
      await at.whole('on a picture');
      await at.unsaved('on a picture');
    }
  },
  'words in a panel': {
    blocks: [{ ...TALL, kind: 'panel', title: 'panel' }, { ...SIDE, kind: 'panel', fill: 'accent' }],
    run: async (at) => {
      await at.taller('tall', 'side');
      await at.unsaved('on a panel');
    }
  },
  'words in a days block': {
    blocks: ['card', 'accent'].map((fill, i) => ({ ...[TALL, SIDE][i], fill, kind: 'schedule', md: '', days: Array(7).fill([TALL, SIDE][i].md) })),
    run: async (at) => {
      await at.taller('tall', 'side');
      for (const width of at.phone ? [] : [860, 900, 960, 1020]) {
        await at.page.setViewportSize({ width, height: 1000 });
        await at.whole(`on a days block at ${width}`);
      }
      await at.unsaved('on a days block');
    }
  },
  'an editor that is closed': {
    on: 'desktop',
    engine: 'chromium',
    run: async (at) => {
      const memory = await at.context.newCDPSession(at.page);
      await at.page.evaluate(() => {
        window.opened = [];
      });
      for (let i = 0; i < 8; i += 1) {
        await at.page.evaluate(() => window.opened.push(new WeakRef(document.querySelector('#about-canvas'))));
        await wait(700);
        await at.page.locator('#about-done').click();
        await at.page.locator('#about-edit:not([disabled])').waitFor();
        await wait(700);
        await at.page.locator('#about-edit').click();
        await at.page.locator('#about-canvas [data-block]').first().waitFor();
      }
      const kept = async () => {
        await memory.send('HeapProfiler.collectGarbage');
        return at.page.evaluate(() => window.opened.filter((canvas) => canvas.deref()).length);
      };
      let left = await kept();
      for (let i = 0; i < 10 && left > 1; i += 1) {
        await wait(200);
        left = await kept();
      }
      expect(left <= 1, `${left} of 8 closed editors stay in memory`);
      await at.unsaved('after opening and closing');
    }
  },
  'a narrow block on its own page after a smaller text size': {
    on: 'desktop',
    cols: 32,
    blocks: SHORT_WORDS,
    run: pageFollows(125, 100)
  },
  'a narrow block on its own page after a larger text size': {
    on: 'desktop',
    cols: 32,
    blocks: SHORT_WORDS,
    run: pageFollows(100, 125)
  },
  'many long narrow texts while the text gets smaller': {
    on: 'desktop',
    cols: 32,
    blocks: Array.from({ length: 60 }, (_, i) => block(`m${i}`, 1 + (i % 30), 1 + Math.floor(i / 30) * 8, 1, 8, `{2xl|W} ${'Won moss '.repeat(60).trim()}`)),
    run: (at) => formsKept(at, true)
  },
  'narrow blocks of many headings while the text gets smaller': {
    on: 'desktop',
    cols: 32,
    blocks: Array.from({ length: 12 }, (_, i) => block(`m${i}`, 1 + i, 1, 1, 8, '# W\n'.repeat(2475))),
    run: (at) => formsKept(at, false)
  },
  'narrow days while the text gets smaller': {
    on: 'desktop',
    width: NARROW,
    cols: 32,
    blocks: DAY_WORDS,
    run: wordsFollow(125, 100, false)
  },
  'narrow days while the text gets larger': {
    on: 'desktop',
    width: NARROW,
    cols: 32,
    blocks: DAY_WORDS,
    run: wordsFollow(100, 125, false)
  },
  'narrow days behind the settings while the text gets smaller': {
    on: 'desktop',
    width: NARROW,
    cols: 32,
    blocks: DAY_WORDS,
    run: wordsFollow(125, 100, true)
  },
  'narrow texts in the editor while the text gets smaller': {
    on: 'desktop',
    width: NARROW,
    cols: 32,
    blocks: TEXT_WORDS,
    run: wordsFollow(125, 100, false)
  },
  'larger text behind the settings': {
    on: 'desktop',
    run: async (at) => {
      await at.taller('tall', 'side');
      await at.page.locator('#about-settings').click();
      await at.page.locator('#about-settings-close').waitFor();
      const other = await at.context.newPage();
      await other.goto(`${BASE}/profile/billy`);
      await other.evaluate(() => localStorage.setItem('settings.textSize', '125'));
      await other.close();
      await until(async () => (await at.page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))) > 16, 'the text gets larger');
      await at.page.locator('#about-settings-close').click();
      await at.page.locator('#about-settings-close').waitFor({ state: 'detached' });
      await at.whole('after the settings close');
      await at.unsaved('after larger text');
    }
  },
  'a coloured heading made narrower': {
    on: 'desktop',
    blocks: [{ ...TALL, kind: 'heading', fill: 'accent', md: '', title: LONG, h: 2 }],
    run: async (at) => {
      await until(async () => (await at.one('tall')).h > 2, 'the heading is drawn taller than saved');
      await at.keys('tall', 'Alt+Shift+ArrowLeft');
      await at.saved('after a coloured heading is made narrower', { tall: { w: TALL.w - 1 } });
      const now = await at.one('tall');
      expect(now.h > 2 && now.over <= 1, `the heading is drawn ${now.h} rows with ${now.over} px cut`);
    }
  },
  'a narrow list made narrower with the keyboard': {
    on: 'desktop',
    cols: 32,
    blocks: thin(2),
    run: (at) => heightKept(at, () => at.keys('tall', 'Alt+Shift+ArrowLeft'), 1)
  },
  'a narrow list made narrower in its window': {
    on: 'desktop',
    cols: 32,
    blocks: thin(2),
    run: (at) =>
      heightKept(
        at,
        async () => {
          await at.keys('tall', 'Enter');
          await at.page.locator('#about-set-w-less').click();
          await at.page.locator('#about-modal-close').click();
        },
        1
      )
  },
  'a narrow list made narrower by a quick drag': {
    on: 'desktop',
    cols: 32,
    blocks: thin(2),
    run: (at) =>
      heightKept(
        at,
        async () => {
          await at.focus('tall');
          const spot = await at.page.locator('#about-resize-w').boundingBox();
          const step = (await at.pitch()).step / 2;
          const [x, y] = [spot.x + spot.width / 2, spot.y + spot.height / 2];
          await at.page.mouse.move(x, y);
          await at.page.mouse.down();
          await at.page.mouse.move(x - step, y);
          await at.page.mouse.up();
        },
        1
      )
  },
  'a narrow list made narrower by undo and redo': {
    on: 'desktop',
    cols: 32,
    blocks: thin(1),
    run: async (at) => {
      const keptAs = async (way, w, h) => {
        const { saved } = await narrowed(at, () => at.page.locator(`#about-${way}`).click(), w);
        expect(saved === h, `${way} to ${w} columns saves ${saved} rows, not ${h}`);
      };
      const first = at.blocks[0].h;
      const wide = (await narrowed(at, () => at.keys('tall', 'Alt+Shift+ArrowRight'), 2)).saved;
      await keptAs('undo', 1, first);
      await keptAs('redo', 2, wide);
      const thinner = await narrowed(at, () => at.keys('tall', 'Alt+Shift+ArrowLeft'), 1);
      expect(thinner.saved === thinner.drawn, `the block is drawn ${thinner.drawn} rows and saved ${thinner.saved}`);
      await keptAs('undo', 2, wide);
      await keptAs('redo', 1, thinner.saved);
    }
  },
  'fonts that arrive late': {
    on: 'desktop',
    width: 1000,
    blocks: HEADINGS,
    lateFonts: true,
    run: async (at) => {
      const loaded = () => at.page.evaluate(() => [...document.fonts].filter((font) => font.status === 'loaded').map((font) => font.family));
      await at.still();
      const early = await loaded();
      expect(early.length === 0, `${early} is there before the page is measured`);
      expect(at.fonts.asked > 0, 'the page asked for no font');
      at.fonts.arrive();
      await wait(FONT_MS);
      await at.page.evaluate(() => document.fonts.ready.then(() => undefined));
      expect((await loaded()).length > 0, 'the fonts did not arrive');
      const drawn = await at.still();
      const stuck = drawn.filter((b, i) => b.h >= HEADING_ROOMS[Math.floor(i / 4)]);
      expect(stuck.length === 0, `${stuck.length} boxes reach the block under them, so they cannot grow`);
      const short = drawn.filter((b) => b.over > 1);
      expect(short.length === 0, `${short.length} boxes are too short after the fonts arrive, the worst by ${Math.max(0, ...short.map((b) => b.over))} px`);
      await at.unsaved('after the fonts arrive');
      expect(await at.page.locator('#about-undo').isDisabled(), 'measuring again lights undo');
    }
  },
  'undo with the mouse held': {
    run: async (at) => {
      await at.taller('tall', 'side');
      await at.focus('tall');
      await at.page.mouse.move(...(await at.cell(2, 1)));
      await at.page.mouse.down();
      await at.page.locator('#about-lifted').waitFor();
      await at.page.keyboard.press('Alt+Shift+ArrowRight');
      await until(async () => (await at.one('tall')).w === TALL.w + 1, 'the held block gets wider');
      await at.page.keyboard.press('Control+z');
      await until(async () => (await at.one('tall')).w === TALL.w, 'undo makes it narrow again');
      await at.page.mouse.up();
      await at.page.locator('#about-lifted').waitFor({ state: 'detached' });
      await at.whole('after an undo');
      await at.saved('after an undo');
      expect(await at.page.locator('#about-undo').isDisabled(), 'undo is still lit after everything was undone');
      expect(await at.page.locator('#about-redo').isEnabled(), 'redo is gone after an undo');
    }
  },
  'undo before a pressed block lifts': {
    on: 'desktop',
    run: async (at) => {
      await at.taller('tall', 'side');
      await at.focus('tall');
      await at.page.mouse.move(...(await at.cell(2, 1)));
      await at.page.mouse.down();
      await at.page.keyboard.press('Alt+Shift+ArrowRight');
      await at.page.keyboard.press('Control+z');
      await at.page.mouse.up();
      await at.whole('after an undo before the lift');
      expect((await at.one('tall')).w === TALL.w, 'undo does not make the block narrow again');
      expect(await at.page.locator('#about-undo').isDisabled(), 'undo is still lit after everything was undone');
    }
  },
  'a key while a block is dragged': {
    on: 'desktop',
    run: async (at) => {
      await at.taller('tall', 'side');
      await at.focus('small');
      const from = await at.one('small');
      await at.page.mouse.move(...(await at.cell(2, from.row)));
      await at.page.mouse.down();
      await at.page.locator('#about-lifted').waitFor();
      await at.page.mouse.move(...(await at.cell(9, from.row)), { steps: 4 });
      await at.page.keyboard.press('Alt+ArrowDown');
      await at.page.mouse.up();
      await at.whole('after a key in a drag');
      await at.saved('after a key in a drag', { small: { row: SMALL.row + 1 } });
      await at.page.locator('#about-undo').click();
      expect(await at.page.locator('#about-undo').isDisabled(), 'one key in a drag makes more than one undo step');
    }
  },
  'a long hold after an undo': {
    on: 'desktop',
    run: async (at) => {
      await at.taller('tall', 'side');
      await at.focus('tall');
      await at.page.mouse.move(...(await at.cell(2, 1)));
      await at.page.mouse.down();
      await at.page.keyboard.press('Control+z');
      await wait(600);
      await at.page.mouse.up();
      await wait(300);
      expect((await at.page.locator('#about-modal-close').count()) === 0, 'letting go after an undo opens the block');
      await at.whole('after a long hold');
      await at.unsaved('after a long hold');
    }
  },
  'an arrow on a held handle': {
    on: 'desktop',
    run: async (at) => {
      await at.taller('tall', 'side');
      const { h } = await at.one('tall');
      const handle = at.page.locator('#about-resize-h');
      const box = await handle.boundingBox();
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await at.page.mouse.move(x, y);
      await at.page.mouse.down();
      await at.page.mouse.move(x, y + (await at.pitch()).step * 2, { steps: 4 });
      await handle.focus();
      await at.page.keyboard.press('ArrowDown');
      await at.page.mouse.up();
      await at.saved('after an arrow on a held handle', { tall: { h: h + 1 } });
      await at.page.locator('#about-undo').click();
      expect(await at.page.locator('#about-undo').isDisabled(), 'one arrow on a held handle makes more than one undo step');
    }
  },
  'Escape while a corner is held': {
    on: 'desktop',
    run: async (at) => {
      await at.taller('tall', 'side');
      await at.focus('tall');
      const was = await at.one('tall');
      const corner = await at.page.locator('#about-resize-wh').boundingBox();
      await at.page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2);
      await at.page.mouse.down();
      await at.page.mouse.move(corner.x - 90, corner.y + 90, { steps: 4 });
      await at.page.keyboard.press('Escape');
      await at.page.mouse.up();
      await at.whole('after a cancelled resize');
      const now = await at.one('tall');
      expect(now.w === was.w && now.h === was.h, `a cancelled resize leaves the block at ${now.w} by ${now.h}, not ${was.w} by ${was.h}`);
      await at.unsaved('after a cancelled resize');
    }
  },
  'the window left while a corner is held': {
    on: 'desktop',
    run: async (at) => {
      await at.taller('tall', 'side');
      const was = await at.one('tall');
      await at.corner('tall', -2, 2);
      await at.page.evaluate(() => window.dispatchEvent(new Event('blur')));
      await at.page.mouse.up();
      await at.whole('after leaving the window with a corner held');
      const now = await at.one('tall');
      expect(now.w === was.w && now.h === was.h, `leaving the window with a corner held leaves the block at ${now.w} by ${now.h}, not ${was.w} by ${was.h}`);
      await at.unlit('after leaving the window with a corner held');
      await at.unsaved('after leaving the window with a corner held');
    }
  },
  'undo while a corner is held': {
    on: 'desktop',
    run: async (at) => {
      await at.taller('tall', 'side');
      const was = await at.one('tall');
      await at.keys('small', 'Alt+ArrowRight');
      await at.corner('tall', -2, 2);
      await at.page.keyboard.press('Control+z');
      await at.page.mouse.up();
      await at.whole('after an undo with a corner held');
      const now = await at.one('tall');
      expect(now.w === was.w && now.h === was.h, `undo with a corner held leaves the block at ${now.w} by ${now.h}, not ${was.w} by ${was.h}`);
      await at.saved('after an undo with a corner held');
    }
  },
  'a corner dragged out and back': {
    on: 'desktop',
    run: async (at) => {
      await at.taller('tall', 'side');
      const back = await at.corner('tall', -2, 2);
      await back();
      await at.page.mouse.up();
      await at.whole('after a corner dragged out and back');
      await at.unlit('after a corner dragged out and back');
      await at.unsaved('after a corner dragged out and back');
    }
  },
  'a block put back by mouse': {
    on: 'desktop',
    run: async (at) => {
      await at.taller('tall', 'side');
      await at.carry('small', 2, 1);
      await at.page.mouse.move(...(await at.cell(SMALL.col + 1, SMALL.row)), { steps: 5 });
      await at.page.mouse.up();
      await at.whole('after a block is put back');
      await at.unlit('after a block is put back');
      await at.unsaved('after a block is put back');
    }
  },
  'a keyboard drop while a corner is held': {
    on: 'desktop',
    blocks: [{ ...TALL, md: 'short', h: 4 }, SIDE, { ...SMALL, row: 10 }],
    run: async (at) => {
      await at.taller('side');
      await at.focus('tall');
      await at.keys('small', 'm');
      const handle = await at.page.locator('#about-resize-h').boundingBox();
      const [x, y] = [handle.x + handle.width / 2, handle.y + handle.height / 2];
      await at.page.mouse.move(x, y);
      await at.page.mouse.down();
      await at.page.mouse.move(x, y + (await at.pitch()).step * 4, { steps: 5 });
      for (const press of ['ArrowUp', 'ArrowUp', 'ArrowUp', 'm']) await at.page.keyboard.press(press);
      await at.page.mouse.up();
      await at.whole('after a keyboard drop with a corner held');
      await at.saved('after a keyboard drop with a corner held', { small: { row: 7 } });
    }
  },
  'a block added by keys while another is carried': {
    on: 'desktop',
    blocks: [{ ...SIDE, md: 'short', col: 13, row: 3, w: 3 }],
    run: async (at) => {
      await at.whole('before anything is pressed');
      await at.focus('side');
      await at.carry('side', 0, 6);
      for (let i = 0; i < 4; i += 1) await at.page.keyboard.press('ArrowDown');
      await at.page.keyboard.press('Enter');
      await at.page.locator('#about-cell-picker').waitFor();
      await at.page.keyboard.press('Enter');
      await until(async () => (await at.look()).length === 2, 'the keys add a block');
      await at.page.mouse.up();
      await at.whole('after a block added by keys while another is carried');
      const added = await at.saved('after a block added by keys while another is carried');
      expect(added.length === 1, `${added.length} blocks are added`);
    }
  },
  ...Object.fromEntries(
    [
      ['a row of three', [5, 4, 7], 1],
      ['a row of four too narrow for the small grid', [3, 3, 3, 7], 2]
    ].flatMap(([what, widths, straight]) => WIDTHS.map((width) => [
      `${what} goes to the small grid and back with every word, window ${width}`,
      {
        on: 'desktop',
        width,
        blocks: ROW(widths),
        run: async (at) => {
          await at.whole('before the press');
          const saved = await at.pressed('small');
          sameFromEveryWindow(at, what, saved);
          const small = saved.slice(0, widths.length);
          await at.whole('after small');
          const starts = new Set(small.map((b) => b.row));
          expect(starts.size === straight, `the row starts on ${starts.size} rows, not ${straight}`);
          expect(small.every((b) => b.w > 1), 'a block became one column wide');
          await at.pressed('normal');
          await at.whole('after small and normal');
          await at.undone('after two undos', 2);
        }
      }
    ]))
  ),
  ...Object.fromEntries(
    Object.entries(TALL_WORDS).map(([what, mid]) => [
      `${what} in a full row keeps every word on the small grid`,
      {
        on: 'desktop',
        mid,
        run: async (at) => {
          await at.whole('before the press');
          await at.pressed('small');
          await at.whole('after small');
        }
      }
    ])
  ),
  ...Object.fromEntries(
    PRESSED_WORDS.map(([what, width, textSize, mid, cols = COLS]) => [
      `${what} that showed every word shows them all on the small grid, window ${width}, text size ${textSize}`,
      {
        on: 'desktop',
        width,
        textSize,
        cols,
        mid,
        run: async (at) => {
          await at.whole('before the press');
          await at.pressed('small');
          await at.whole('after small');
        }
      }
    ])
  ),
  ...Object.fromEntries(
    CUT_LISTS.map(([count, h, width, textSize]) => [
      `a list of ${count} lines that was cut shows the same share of them on the small grid, window ${width}, text size ${textSize}`,
      {
        on: 'desktop',
        width,
        textSize,
        blocks: [...[5, 5, 6].map((w, i) => block(`r${i}`, 1 + [0, 5, 10][i], 1, w, h, i === 1 ? thingsOf(count) : 'a few words')), block('foot', 1, h + 1, COLS, 2, 'thanks for reading')],
        run: async (at) => {
          const before = await at.shares('r1');
          expect(before < 0.98, `the list shows ${Math.round(before * 100)}% before the press, so nothing is cut`);
          sameFromEveryWindow(at, `list ${count}`, await at.pressed('small'));
          const after = await at.shares('r1');
          expect(after >= before - 0.01, `the list showed ${Math.round(before * 100)}% before the press and ${Math.round(after * 100)}% after`);
        }
      }
    ])
  ),
  'a long page that showed every word shows them all on the small grid': {
    on: 'desktop',
    width: 900,
    blocks: longPage,
    run: async (at) => {
      await at.whole('before the press');
      await at.pressed('small');
      await at.whole('after small');
    }
  },
  'the titles on picture panels are whole for a visitor after small': {
    on: 'desktop',
    width: 900,
    blocks: PANELS,
    run: async (at, browser) => {
      const visited = async (blocks, cols) => {
        const guest = await open(browser, at.engine, { guest: true, width: 900, blocks, cols });
        try {
          await guest.page.locator('[data-kind="panel"] h3').first().waitFor();
          await guest.page.evaluate(() => document.fonts.ready.then(() => undefined));
          return await titlesPast(guest.page);
        } finally {
          await guest.context.close();
        }
      };
      const before = await visited(PANELS, COLS);
      expect(before.length === 2 && before.every((px) => px === 0), `before the press the titles end ${before} px past their panels`);
      const after = await visited(await at.pressed('small'), 8);
      expect(after.length === 2 && after.every((px) => px === 0), `after small the titles end ${after} px past their panels`);
    }
  },
  ...Object.fromEntries(
    WIDTHS.map((width) => [
      `a page used to its last row keeps every block on the small grid, window ${width}`,
      {
        on: 'desktop',
        width,
        blocks: FULL_PAGE,
        run: async (at) => {
          await at.still();
          const small = await at.pressed('small');
          sameFromEveryWindow(at, 'a full page', small);
          expect(small.every((b) => b.row + b.h - 1 <= 80 && b.col + b.w - 1 <= 8), 'a block hangs over the end of the page');
          expect((await at.still()).length === FULL_PAGE.length, 'a block is not drawn');
          await at.undone('after undo');
        }
      }
    ])
  )
};

async function main() {
  let bad = 0;
  let good = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch(engine === 'chromium' ? { ignoreDefaultArgs: ['--hide-scrollbars'] } : {});
    const widthOf = ({ width }) => (width === NARROW ? NARROW[engine] : width);
    const jobs = Array.from({ length: ROUNDS }, () =>
      Object.entries(CASES).flatMap(([name, one]) => ['desktop', 'phone'].filter((where) => (!one.on || one.on === where) && (!one.engine || one.engine === engine)).map((where) => ({ name: `${engine} ${where === 'phone' ? 'phone' : widthOf(one) || 800}: ${name}`, one, where })))
    )
      .flat()
      .filter(({ name }) => ONLY.test(name));
    const lane = async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        let at;
        try {
          const { mid, cols } = job.one;
          const rowsOf = (words) => rowsDrawn(browser, engine, { ...job.one, mid: words });
          const blocks = mid ? inRow(mid, await rowsOf(mid), cols) : typeof job.one.blocks === 'function' ? await job.one.blocks(rowsOf) : job.one.blocks;
          at = await open(browser, engine, { phone: job.where === 'phone', width: widthOf(job.one), blocks, lateFonts: job.one.lateFonts, cols, textSize: job.one.textSize });
          await job.one.run(at, browser);
          expect(!at.errors.length, `page errors: ${at.errors}`);
          good += 1;
          console.log(`ok   ${job.name}`);
        } catch (e) {
          bad += 1;
          console.log(`FAIL ${job.name}: ${e.message.split('\n')[0]}`);
        } finally {
          await at?.context.close();
        }
      }
    };
    await Promise.all(Array.from({ length: LANES }, lane));
    await browser.close();
  }
  console.log(`${good} passed, ${bad} failed`);
  process.exit(bad || !good ? 1 : 0);
}

main();
