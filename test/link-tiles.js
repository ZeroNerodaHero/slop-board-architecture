const playwright = require('./browser');
const { open, show } = require('./settings-scale');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const DOTS_AND_FADE = 20;
const MIDDLE = 'secure-session-check.xn--bcher-kva.and-many-more-words-in-between.and-some-more';
const START = `xax.xox.${MIDDLE}`;
const OTHER_START = `xox.xax.${MIDDLE}`;
const HOSTS = { evil: `${START}.evil.example`, same: `${OTHER_START}.evil.example`, kind: `${START}.kind.example`, short: 'a.example' };
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};

async function tile(browser, { width, size, host, css }) {
  const socials = { layout: 'grid', size, links: [host, `filler.${START}.example`, 'b.example', 'c.example'].map((one) => ({ kind: 'web', url: `https://${one}/`, label: 'log in' })) };
  const { context, page } = await open(browser, { width, socials });
  try {
    await show(page, 'profile');
    if (css) await page.addStyleTag({ content: css });
    const link = page.locator('#profile-links a').first();
    await link.scrollIntoViewIfNeeded();
    const seen = await link.evaluate((el) => {
      const line = el.lastElementChild;
      const edges = (box) => ({ left: box.left, top: box.top, right: box.right, bottom: box.bottom, width: box.width, height: box.height });
      const text = document.createTreeWalker(line, NodeFilter.SHOW_TEXT).nextNode();
      const range = document.createRange();
      range.selectNodeContents(text);
      const parts = [line, ...line.querySelectorAll('*')].flatMap((one) => [null, '::before', '::after'].map((piece) => getComputedStyle(one, piece)));
      return {
        tile: edges(el.getBoundingClientRect()),
        line: edges(line.getBoundingClientRect()),
        text: edges(range.getBoundingClientRect()),
        last: line.lastElementChild && edges(line.lastElementChild.getBoundingClientRect()),
        first: line.firstElementChild && edges(line.firstElementChild.getBoundingClientRect()),
        cut: line.querySelector('[data-site-cut]')?.getBoundingClientRect().width,
        words: line.textContent,
        painted: parts.some((style) => style.backgroundColor !== 'rgba(0, 0, 0, 0)' || style.backgroundImage !== 'none')
      };
    });
    const { left, top, width: wide, height } = seen.line;
    const end = wide > DOTS_AND_FADE + 10 ? await page.screenshot({ clip: { x: Math.ceil(left) + DOTS_AND_FADE, y: top, width: Math.floor(wide) - DOTS_AND_FADE, height } }) : null;
    return { ...seen, end };
  } finally {
    await context.close();
  }
}

const TESTS = {};
for (const width of [1440, 390])
  for (const size of ['small', 'medium', 'large'])
    TESTS[`${width} wide: a ${size} link tile always shows the end of its address`] = async (browser) => {
      const all = {};
      for (const [name, host] of Object.entries(HOSTS)) {
        const one = await tile(browser, { width, size, host });
        all[name] = one;
        expect(one.words === host, `${name}: the address reads ${one.words}`);
        expect(!one.painted, `${name}: a patch of colour stands behind the address`);
        expect(one.line.left >= one.tile.left && one.line.right <= one.tile.right, `${name}: the address leaves its tile`);
      }
      const { evil, same, kind, short } = all;
      expect(evil.end && same.end && kind.end, 'the long addresses are not drawn');
      expect(!evil.end.equals(kind.end), 'two addresses with other ends look the same');
      expect(evil.end.equals(same.end), 'two addresses with the same end look different');
      expect(evil.cut > 0, 'no dots stand before the cut address');
      expect(!short.cut && short.text.left >= short.line.left - 0.1 && short.text.right <= short.line.right + 0.1 && Math.abs(short.text.top - short.line.top) < 3, `a short address is cut: ${JSON.stringify({ ...short, end: null })}`);
      const middle = ({ left, right }) => (left + right) / 2;
      expect(Math.abs(middle(short.line) - middle(short.tile)) < 0.6, 'a short address is not in the middle');
      for (const one of [evil, kind]) expect(one.tile.width === short.tile.width && one.tile.height === short.tile.height, `the tile changed its size: ${JSON.stringify([one.tile, short.tile])}`);
    };

const wholeLine = async (browser, high, css) => {
  for (const width of [1440, 390])
    for (const name of ['evil', 'short']) {
      const one = await tile(browser, { width, size: 'medium', host: HOSTS[name], css });
      const say = (what) => `${name} at ${width}: ${what} ${JSON.stringify({ ...one, end: null })}`;
      expect(one.last?.height >= high && one.line.height >= one.last.height - 0.1, say('the lower part of the address is cut'));
      if (name === 'evil') expect(one.cut > 0 && Math.abs(one.first.top - one.line.top) < 0.6 && one.first.height >= one.last.height - 0.1 && one.last.top >= one.line.bottom - 0.1, say('the dots left their line'));
    }
};
TESTS["a reader's own line height leaves the address and its dots in their line"] = (browser) => wholeLine(browser, 17.9, '* { line-height: 1.5 !important }');

const LARGE_FONT = 'a minimum font size of 16 leaves the address and its dots in their line';
TESTS[LARGE_FONT] = async () => {
  const browser = await playwright.chromium.launch({ args: ['--blink-settings=minimumFontSize=16'] });
  try {
    await wholeLine(browser, 15.9);
  } finally {
    await browser.close();
  }
};

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = Object.entries(TESTS).filter(([name]) => (engine === 'chromium' || name !== LARGE_FONT) && ONLY.test(`${engine}: ${name}`));
    const lane = async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        const [name, run] = job;
        try {
          await run(browser);
          console.log(`PASS  ${engine}: ${name}`);
        } catch (e) {
          failed += 1;
          console.log(`FAIL  ${engine}: ${name}  ${e.message.split('\n')[0]}`);
        }
      }
    };
    await Promise.all(Array.from({ length: LANES }, lane));
    await browser.close();
  }
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();
