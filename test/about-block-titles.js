const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 4);
const VIEWS = {
  phone: { width: 390, height: 844, touch: true, size: 100 },
  'turned phone': { width: 740, height: 360, touch: true, size: 100 },
  'turned phone at 125': { width: 740, height: 360, touch: true, size: 125 },
  tablet: { width: 1024, height: 768, touch: true, size: 100 },
  'tablet at 125': { width: 1024, height: 768, touch: true, size: 125 },
  'computer at 80': { width: 1280, height: 800, touch: false, size: 80 },
  computer: { width: 1280, height: 800, touch: false, size: 100, theme: 'light' }
};
const ALL = Object.keys(VIEWS);
const WORD = 'extraordinarilylongottersong';
const SHORT = 'a song of otters';
const LINK = 'https://example.com/';
const ODD = ['otter'.repeat(8), `${LINK}otters-and-moss`, 'moss-covered-riverbank', 'かわうそが川で泳いでいる', '🦦🌿🦦🌿🦦🌿'];
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const same = (got, want, what) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
};
const block = (id, more) => ({
  id: id.padEnd(11, '0'), kind: 'text', col: 1, row: 1, w: 16, h: 4, phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '',
  font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', md: '', file: 0, bg: 0, ...more
});
const kindsOf = (title) => ({
  socials: { kind: 'socials', title },
  sound: { kind: 'sound', title, file: 8 },
  painted: { kind: 'sound', title, file: 8, fill: 'accent', accent: '#ff8800' },
  bare: { kind: 'sound', title, file: 8, fill: 'none', font: 'display' },
  clip: { kind: 'clip', title, file: 9 },
  panel: { kind: 'panel', title, md: 'moss' },
  header: { kind: 'panel', title, md: 'moss', fill: 'accent' },
  divider: { kind: 'divider', title },
  quote: { kind: 'quote', md: 'moss', sub: title }
});
const buttonsOf = (title) => ({
  label: { kind: 'panel', title: 'a', md: 'moss', label: title, link: LINK },
  address: { kind: 'panel', title: 'a', md: 'moss', href: `${LINK}${title}` }
});
const laid = (kinds, widths) =>
  Object.entries(kinds).flatMap(([name, more], i) => widths.map((w, j) => block(`${name}${w}`, { ...more, w, row: 1 + Math.floor(i / 2) * 5, col: 1 + (i % 2) * 8 + widths.slice(0, j).reduce((a, b) => a + b, 0) })));
const TITLED = laid(kindsOf(WORD), [1, 2, 3]);
const BUTTONS = laid(buttonsOf(WORD), [2, 3]);
const STRANGE = ODD.flatMap((title, i) => laid({ [`odd${i}x`]: { kind: 'sound', title, file: 8 } }, [1, 2, 3]).map((b) => ({ ...b, row: 1 + i * 5 })));
const FITTING = laid(kindsOf(SHORT), [2, 6]);
const LINKS = { layout: 'row', size: 'medium', links: [{ kind: 'github', url: 'https://github.com/example', label: '' }] };

const shownIn = (view, blocks) => (VIEWS[view].width < 768 ? blocks.filter((b) => b.kind !== 'socials') : blocks);
const roomy = (found, view) => (view.size > 100 ? found.filter(({ all, box }) => !(all.startsWith('—') && box.right - box.left < 45)) : found);

async function open(browser, view, { blocks, edit = false }) {
  const { width, height, touch, size, theme = 'dark' } = VIEWS[view];
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, serviceWorkers: 'block', reducedMotion: 'reduce', colorScheme: theme });
  await context.addInitScript(([text, name]) => {
    if (location.protocol === 'about:') return;
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    localStorage.setItem('settings.textSize', String(text));
    localStorage.setItem('settings.theme', JSON.stringify({ kind: 'preset', name }));
  }, [size, theme]);
  const { host } = new URL(BASE);
  await context.routeWebSocket(/.*/, () => {});
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const whole = { cols: 16, pcols: 3, blocks, changed: false, cut: false, followers: 3, joined: null, avatar: null, socials: LINKS };
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt|media)\//, async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    if (p === '/api/me') return json(edit ? { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: true, held: [], oauth_verified: true } : { id: null, name: null });
    if (p === '/api/users/ann') return json({ name: 'ann', bio: 'words', verified: true, avatar: null, presence: 'online', followers: 3 });
    if (p === '/api/users/ann/about-blocks' && req.method() === 'PUT') return json({ ...whole, ...req.postDataJSON(), changed: true });
    if (p === '/api/users/ann/about-blocks' || p === '/api/users/ann/about-blocks/draft') return json(whole);
    if (p === '/api/users/ann/about-blocks/presets') return json({ slots: [null, null, null] });
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (['/api/following', '/api/groups', '/api/dms', '/api/me/watches'].includes(p)) return json([]);
    return json(null, req.method() === 'GET' ? 404 : 403);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(`${BASE}/profile/ann`, { waitUntil: 'domcontentloaded' });
  if (edit) {
    await page.locator('#about-edit').click();
    await page.locator('#about-undo').waitFor();
  }
  const drawn = edit ? blocks : shownIn(view, blocks);
  await page.locator(edit ? '#about-canvas [data-block]' : '[data-kind]').nth(drawn.length - 1).waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await wait(edit ? 800 : 300);
  return { context, page };
}

const PAGE = '[data-kind]';
const GRID = '#about-canvas [data-block]';
const FACE = '#about-modal-face';
const linesOf = (page, where, wanted) =>
  page.evaluate(([spots, words]) =>
    [...document.querySelectorAll(spots)].flatMap((cell) => {
      const box = cell.getBoundingClientRect();
      const walk = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      const found = [];
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        if (!words.some((word) => node.data.includes(word))) continue;
        const range = document.createRange();
        const letters = [...node.data].reduce((all, letter) => {
          const from = all.at(-1)?.to ?? 0;
          return [...all, { letter, from, to: from + letter.length }];
        }, []);
        const lines = [];
        for (const { letter, from, to } of letters) {
          range.setStart(node, from);
          range.setEnd(node, to);
          const r = range.getBoundingClientRect();
          if (!r.width) continue;
          const line = lines.at(-1);
          if (line && Math.abs(r.top - line.top) < r.height / 3) Object.assign(line, { text: line.text + letter, left: Math.min(line.left, r.left), right: Math.max(line.right, r.right) });
          else lines.push({ text: letter, left: r.left, right: r.right, top: r.top, bottom: r.bottom });
        }
        const el = node.parentElement;
        const css = getComputedStyle(el);
        const scale = el.offsetWidth ? el.getBoundingClientRect().width / el.offsetWidth : 1;
        const room = (el.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight)) * scale;
        found.push({ text: node.data, all: el.closest('h3, a, figcaption, span')?.textContent, box: { left: box.left, right: box.right, top: box.top }, room, lines });
      }
      return found;
    }), [where, wanted]);

const inside = (found, count, what) => {
  same(found.length, count, `${what}: titles found`);
  const out = found.flatMap(({ text, box, lines }) => lines.filter((line) => line.right > box.right + 0.5 || line.left < box.left - 0.5).map((line) => `${text.slice(0, 12)} in ${Math.round(box.right - box.left)} px: "${line.text}" is ${(line.right - box.right).toFixed(1)} px over`));
  same(out, [], `${what}: lines over the border`);
};
const broken = (found) => found.filter(({ lines }) => lines.length > 1).length;
const wholeWords = (found, what) => {
  const torn = found.flatMap(({ text, room, lines }) => {
    const parts = lines.flatMap(({ text: line, left, right }) => (line.trim() && !line.trim().includes(' ') ? [{ part: line.trim(), width: right - left }] : []));
    return text.split(' ').flatMap((word) => {
      const i = parts.findIndex(({ part }) => part !== word && word.startsWith(part));
      const of = i < 0 ? [] : parts.slice(i, i + 1 + parts.slice(i + 1).findIndex(({ part }) => word.endsWith(part)) + 1);
      const width = of.reduce((sum, one) => sum + one.width, 0);
      return of.length > 1 && width <= room - 0.5 ? [`${word} of ${Math.round(width)} px in ${Math.round(room)} px`] : [];
    });
  });
  same(torn, [], `${what}: words broken that fit on a line`);
};
const openWindow = async (page, id) => {
  await page.locator(`[data-block="${id}"] > [role=button]`).focus();
  await page.keyboard.press('Enter');
  await page.locator(FACE).waitFor();
  await wait(350);
};
const closeWindow = async (page) => {
  await page.locator('#about-modal-close').click();
  await page.locator(FACE).waitFor({ state: 'detached' });
};

const CASES = {
  'page: a long word stays inside every kind of block': {
    views: ALL,
    how: { blocks: TITLED },
    async run({ page, view, name }) {
      const found = await linesOf(page, PAGE, [WORD]);
      same(found.length, shownIn(name, TITLED).length, 'titles');
      inside(roomy(found, view), roomy(found, view).length, 'page');
      if (view.width >= 560) same(broken(found) >= found.length / 2, true, `titles that take more lines, ${broken(found)}`);
      same(found.every(({ all }) => all.endsWith(WORD)), true, 'a broken word is one word');
    }
  },
  'grid: a long word stays inside every kind of block': {
    views: ['phone', 'turned phone', 'tablet', 'tablet at 125', 'computer at 80'],
    how: { blocks: TITLED, edit: true },
    async run({ page, view }) {
      const found = await linesOf(page, GRID, [WORD]);
      same(found.length, TITLED.length, 'titles');
      inside(roomy(found, view), roomy(found, view).length, 'grid');
      same(found.filter(({ box, lines }) => lines[0].top < box.top - 0.5).map(({ text }) => text), [], 'titles that begin above their block');
    }
  },
  'window: a long word stays inside every kind of block': {
    views: ['phone', 'tablet', 'tablet at 125'],
    how: { blocks: TITLED, edit: true },
    async run({ page, view }) {
      for (const { id, w } of TITLED) {
        if (id.startsWith('quote') && w === 1 && view.size > 100) continue;
        await openWindow(page, id);
        inside(await linesOf(page, FACE, [WORD]), 1, `window of ${id}`);
        await closeWindow(page);
      }
    }
  },
  'page: an address, a hyphen, a script without spaces and emoji stay inside': {
    views: ['turned phone', 'tablet', 'computer'],
    how: { blocks: STRANGE },
    async run({ page }) {
      inside(await linesOf(page, PAGE, ODD), STRANGE.length, 'page');
    }
  },
  'page: a word that fits is never broken': {
    views: ['tablet', 'computer', 'phone'],
    how: { blocks: FITTING },
    async run({ page, name }) {
      const found = await linesOf(page, PAGE, [SHORT]);
      same(found.length, shownIn(name, FITTING).length, 'titles');
      wholeWords(found, 'page');
    }
  },
  'page: every line of a broken button is the link': {
    views: ['turned phone', 'tablet', 'computer'],
    how: { blocks: BUTTONS },
    async run({ page }) {
      const found = await linesOf(page, PAGE, [WORD]);
      inside(found, BUTTONS.length, 'page');
      same(broken(found), BUTTONS.length, 'buttons of more than one line');
      const missed = await page.evaluate((word) => {
        const out = [];
        for (const link of [...document.querySelectorAll('[data-kind] a')].filter((a) => a.textContent.includes(word))) {
          link.scrollIntoView({ block: 'center', behavior: 'instant' });
          const range = document.createRange();
          range.selectNodeContents(link.lastChild);
          for (const r of range.getClientRects()) if (document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('a') !== link) out.push(`${link.href} ${Math.round(r.top)}`);
        }
        return out;
      }, WORD);
      same(missed, [], 'lines that are not the link');
      same(await page.getByRole('link', { name: WORD }).count(), BUTTONS.length, 'links read as one word');
    }
  }
};

(async () => {
  let failed = 0;
  let ran = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = Object.entries(CASES).flatMap(([name, { views }]) => views.map((view) => [name, view])).filter(([name, view]) => ONLY.test(`${engine} ${view}: ${name}`));
    await Promise.all(Array.from({ length: LANES }, async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        const [name, view] = job;
        ran += 1;
        let at;
        try {
          at = await open(browser, view, CASES[name].how);
          await CASES[name].run({ ...at, view: VIEWS[view], name: view });
          console.log(`ok   ${engine} ${view}: ${name}`);
        } catch (err) {
          failed += 1;
          console.log(`FAIL ${engine} ${view}: ${name}: ${err.message.split('\n')[0]}`);
        } finally {
          await at?.context.close();
        }
      }
    }));
    await browser.close();
  }
  console.log(failed ? `${failed} of ${ran} failed` : `${ran} of ${ran} pass`);
  process.exit(failed ? 1 : 0);
})();
