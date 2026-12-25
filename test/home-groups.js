const { chromium, webkit } = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const SHOTS = process.env.SHOTS;
const NARROW = { chromium: 768, webkit: process.platform === 'darwin' ? 768 : 774 };
const SIZES = [[880, 790], [1024, 768], [1280, 900], [1600, 1000]];
const PRESS = 40;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkaPhfDwAEBAH/bb0p8QAAAABJRU5ErkJggg==', 'base64');
const BOARD = { slug: 'random', title: 'random', hue: 210, slots: 100, threads: 1, posts: 1, images: 0, archived: 0, postMax: 2000 };
const groupOf = (name, title, tag, members, more = {}) => ({ name, slug: name, title, tag, badge: 'club', color: '#7a3b3b', text_color: null, about: '', icon: null, banner: null, public: true, members, mine: false, created_at: 1765000000, score: 1, ...more });
const GROUPS = [
  groupOf('longest', 'the_very_long_sunday_garden_club', 1258, 12345, { mine: true, banner: 1 }),
  groupOf('longtag', 'late_night_map_drawing_people', 123456789012, 12345),
  groupOf('one', 'tea', 7, 1, { color: '#2f6b4f' }),
  groupOf('joined', 'paper_boats', 4410, 5, { mine: true, color: '#35508f' }),
  groupOf('untagged', 'a_group_from_before_tags_existed', null, 999, { banner: 1 }),
  ...Array.from({ length: 12 }, (_, i) => groupOf(`more${i}`, `quiet_club_${i}`, 2000 + i, 40 - i, { color: '#5a4a7a' }))
];
let failed = 0;
const check = (name, ok, info = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${ok ? '' : info}`);
};
async function open(browser, [width, height]) {
  const host = new URL(BASE).host;
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: SHOTS ? 2 : 1, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => delete window.SharedWorker);
  await context.routeWebSocket(/.*/, (ws) => ws.send(JSON.stringify({ type: 'ready' })));
  let answer;
  const asked = new Promise((resolve) => (answer = resolve));
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const p = new URL(route.request().url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => {});
    if (p === '/api/groups/trending') {
      await asked;
      return json({ updated_at: 1765000000, groups: GROUPS });
    }
    if (route.request().resourceType() === 'image') return route.fulfill({ contentType: 'image/png', body: PNG }).catch(() => {});
    if (p === '/api/feed' || p === '/api/news') return json({ posts: [] });
    if (p === '/api/boards') return json({ boards: [BOARD], totals: BOARD, at: 1 });
    if (p === '/api/board-threads') return json({ boards: [{ slug: 'random', threads: [], next: null }] });
    if (p === '/api/config/turnstile') return json({ enabled: false, siteKey: null });
    if (p === '/api/me') return json({ error: 'not logged in' }, 401);
    return json(null, 404);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  return { context, page, answer };
}
const look = (page) =>
  page.evaluate(() => {
    const edges = (el) => {
      const { left, right, top, bottom, width, height } = el.getBoundingClientRect();
      return { left, right, top, bottom, width, height };
    };
    const cards = [...document.querySelectorAll('#home-groups-list > li > a')];
    return {
      column: edges(document.querySelector('#home-groups').parentElement),
      bones: [...document.querySelectorAll('#home-groups-loading > *')].map(edges).filter((box) => box.height > 1),
      cards: cards.map((card) => {
        const chip = card.querySelector('[id^="home-group-members-"]');
        const [title, tag] = chip.previousElementSibling.firstElementChild.children;
        return {
          name: card.id.replace('home-group-row-', ''),
          box: edges(card),
          chip: edges(chip),
          count: chip.textContent.trim(),
          chipWhole: chip.scrollWidth <= chip.clientWidth,
          title: edges(title),
          titleCut: title.scrollWidth > title.clientWidth,
          tagCut: !!tag && tag.scrollWidth > tag.clientWidth,
          font: getComputedStyle(title).fontSize
        };
      })
    };
  });
const inside = (box, outer) => box.left >= outer.left - 0.5 && box.right <= outer.right + 0.5 && box.top >= outer.top - 0.5 && box.bottom <= outer.bottom + 0.5;
async function size(browser, engine, [width, height]) {
  const at = `${engine} ${width}`;
  const { context, page, answer } = await open(browser, [width, height]);
  await page.waitForSelector('#home-groups-loading', { state: 'attached' });
  await page.evaluate(() => document.fonts.ready);
  const waiting = await look(page);
  answer();
  await page.waitForSelector('#home-groups-list');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(200);
  const { column, cards } = await look(page);
  const narrow = column.width < 320;
  const by = Object.fromEntries(cards.map((card) => [card.name, card]));
  console.log(`NOTE  ${at}: column ${column.width.toFixed(1)}, ${cards.length} cards of ${cards[0].box.height.toFixed(1)}, name ${cards[0].font}`);
  check(`${at}: every card is inside its column`, cards.every((card) => inside(card.box, column)), JSON.stringify({ column, first: cards[0].box }));
  check(`${at}: every member chip is whole and inside its card`, cards.every((card) => card.chipWhole && inside(card.chip, card.box)), JSON.stringify(cards[0]));
  check(`${at}: the counts read in full`, by.longest?.count === '12.3k' && (!by.one || by.one.count === '1'), JSON.stringify(cards.map((card) => card.count)));
  check(`${at}: a card is at least ${PRESS} high`, cards.every((card) => card.box.height >= PRESS), `${cards[0].box.height}`);
  check(`${at}: the cards are ${narrow ? 'small' : 'full'} size`, cards.every((card) => card.font === (narrow ? '16px' : '20px')), cards[0].font);
  check(`${at}: the name gives way and its tag stays`, !by.longest.tagCut && (!narrow || by.longest.titleCut), JSON.stringify(by.longest));
  check(`${at}: a very long tag leaves room for the name`, !by.longtag || by.longtag.title.width >= 20, JSON.stringify(by.longtag));
  check(`${at}: a short name is never cut`, !by.one || (!by.one.titleCut && !by.one.tagCut), JSON.stringify(by.one));
  check(
    `${at}: the loading bones stand where the cards land`,
    waiting.bones.length === cards.length && waiting.bones.every((bone, i) => ['top', 'left', 'width', 'height'].every((side) => Math.abs(bone[side] - cards[i].box[side]) <= 0.5)),
    JSON.stringify({ bones: waiting.bones.length, cards: cards.length, bone: waiting.bones[0], card: cards[0].box })
  );
  if (SHOTS) {
    await page.screenshot({ path: `${SHOTS}/${engine}-${width}.png` });
    await page.locator('#home-groups').screenshot({ path: `${SHOTS}/${engine}-${width}-groups.png` });
  }
  await context.close();
}
(async () => {
  await Promise.all(
    [chromium, webkit].map(async (type) => {
      const browser = await type.launch();
      try {
        await Promise.all([[NARROW[type.name()], 900], ...SIZES].map((one) => size(browser, type.name(), one)));
      } catch (e) {
        check(`${type.name()}: ran to the end`, false, e.message);
      }
      await browser.close();
    })
  );
  process.exit(failed ? 1 : 0);
})();
