process.env.ENGINE ||= 'chromium';
const { expect, runAll, until, wait } = require('./about-mock');
const LINES = 400;
const MOST = 50;
const BOX = '#about-block-modal [contenteditable="true"]';
const BOARD = { slug: 'tech', title: 'tech', hue: 120, slots: 100, threads: 0, posts: 0, images: 0, archived: 0, category: 'main' };
const HOME = {
  '/api/boards': { boards: [BOARD], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: Date.now() },
  '/api/board-threads': { boards: [{ slug: 'tech', threads: [], next: null }] },
  '/api/boards/tech/threads': { board: BOARD, threads: [], next: null },
  '/api/feed': { posts: [] },
  '/api/news': { posts: [] },
  '/api/trending': { updated_at: Date.now() / 1000, groups: [] },
  '/api/explore': { yours: [], discover: [], groups_per_owner: 2 },
  '/api/me/board-filters': { words: [] }
};

const fill = ({ api }) => {
  api.draft.blocks[0].md = 'a few words\n'.repeat(LINES).trim();
};

const enter = async ({ context, tab, press }) => {
  await press('[data-block="held1"] > [role=button]');
  const box = tab.locator(BOX);
  await box.waitFor();
  await until(() => box.evaluate((el) => document.activeElement === el), 'the box has the caret');
  const words = () => box.evaluate((el) => el.innerText.split('\n').filter((line) => line.trim()).length);
  const before = await words();
  expect(before === LINES, `the box has ${before} lines, not ${LINES}`);
  await box.evaluate((el) => {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const texts = [];
    while (walk.nextNode()) texts.push(walk.currentNode);
    getSelection().collapse(texts[texts.length >> 1], 5);
  });
  await wait(700);
  const chrome = await context.newCDPSession(tab);
  await chrome.send('Performance.enable');
  const layouts = async () => (await chrome.send('Performance.getMetrics')).metrics.find(({ name }) => name === 'LayoutCount').value;
  const start = await layouts();
  await tab.keyboard.press('Enter');
  await until(async () => (await words()) === LINES + 1, 'enter parts the line');
  const took = (await layouts()) - start;
  expect(took <= MOST, `enter in the middle of ${LINES} lines took ${took} layouts, more than ${MOST}`);
};

const watchFirstPass = () => {
  const { observe } = ResizeObserver.prototype;
  ResizeObserver.prototype.observe = function (el, ...rest) {
    if (el.id === 'about-canvas' && !window.firstPass) {
      const { gridTemplateColumns, gridTemplateRows } = getComputedStyle(el);
      window.firstPass = { wide: parseFloat(gridTemplateColumns), high: parseFloat(gridTemplateRows) };
    }
    return observe.call(this, el, ...rest);
  };
};

const opensSquare = (size) => async ({ api, context, tab, edit, reload }) => {
  Object.assign(api.draft, { cols: 8, blocks: api.draft.blocks.map((b) => ({ ...b, w: 8 })) });
  await context.addInitScript((text) => localStorage.setItem('settings.textSize', String(text)), size);
  await context.addInitScript(watchFirstPass);
  await reload();
  await edit();
  const { root, wide, high } = await tab.evaluate(() => ({ ...window.firstPass, root: parseFloat(getComputedStyle(document.documentElement).fontSize) }));
  expect(root === (16 * size) / 100, `the text size is ${root}px, not ${size}%`);
  expect(wide > 28 && Math.abs(wide - high) < 0.1, `the first pass draws cells ${wide}px wide and ${high}px high`);
};

runAll({
  ...Object.fromEntries([80, 90, 100, 110, 125].map((size) => [`phone only: the editor opens with square cells at text size ${size}`, opensSquare(size)])),
  'phone only: enter in the middle of a long text lays the page out a few times': async (at) => {
    fill(at);
    await at.reload();
    await at.edit();
    await enter(at);
  },
  'phone only: the same for who comes from the phone home': async (at) => {
    fill(at);
    await at.context.route((url) => url.pathname in HOME, (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(HOME[new URL(route.request().url()).pathname]) }));
    await at.tab.goto(new URL('/', at.home).href);
    await at.press('#home-tab-3');
    await at.press('#home-profile-edit');
    await at.tab.locator('#about-canvas').waitFor();
    await wait(700);
    expect(await at.tab.evaluate(() => performance.getEntriesByType('navigation')[0].name.endsWith('/')), 'the page was loaded again on the way');
    await enter(at);
  }
});
