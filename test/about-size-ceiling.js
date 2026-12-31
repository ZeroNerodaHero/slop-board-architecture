const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINE = process.env.ENGINE || 'chromium';
const NAME = 'ann';
const CEILING = 8 * 16;
const FREEZE_MOST = 5000;
const MARKS = ['xs', 'sm', 'lg', 'xl', '2xl'];
const FACTOR = { xs: 0.75, sm: 0.875, lg: 1.25, xl: 1.5, '2xl': 2 };
const nest = (marks, words) => marks.map((m) => `{${m}|`).join('') + words + '}'.repeat(marks.length);
const deep = (m) => nest(Array(32).fill(m), 'word');
const TEXTS = [
  ...['lg', 'xl', '2xl'].map(deep),
  nest(Array.from({ length: 32 }, (_, i) => ['2xl', 'sm', 'xl', 'lg'][i % 4]), 'word'),
  `# ${deep('2xl').slice(5, -1)}`,
  `- ${deep('2xl').slice(5, -1)}`,
  `> ${deep('xl').slice(4, -1)}`,
  `**{2xl|__{2xl|~~{2xl|[{2xl|{2xl|word}}](https://x.example)}~~}__}**`,
  `{2xl|{2xl|{2xl|{2xl|${'W'.repeat(300)}}}}}`
];
const THREES = MARKS.flatMap((a) => MARKS.flatMap((b) => MARKS.map((c) => [a, b, c])));
const ORDINARY = ['', '# ', '- '].flatMap((start) =>
  Array.from({ length: 5 }, (_, i) =>
    THREES.slice(i * 25, i * 25 + 25)
      .map((marks) => start + nest(marks, 'w'))
      .join('\n')
  )
);
const fill = (unit, n = 9900) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n).toWellFormed();
const TANGLED = [
  fill('aא'),
  fill('سa'),
  fill('س1'),
  fill('ס\u200e'),
  fill('a\u200f'),
  fill('\u202ea\u202c'),
  fill('\u2067a\u2069'),
  fill('سก'),
  `א ${fill("1'")}`,
  `س ${fill('1+')}`,
  `א ${fill('٣،2')}`,
  fill('ס\u{18b00}', 9899),
  fill('س\u00a0字\u00a0'),
  fill('س**a**', 9898),
  `# ${fill('سa', 9000)}`,
  `- ${fill('سa', 9000)}`,
  `> ${fill('سa', 9000)}`,
  (fill('س', 32) + 'a').repeat(300)
];
const glued = (n, item) => Array.from({ length: n }, (_, i) => item(i)).join(',');
const PAIRS = ['tree=עץ', 'car=מכונית', 'milk=חלב', 'door=דלת', 'moon=ירח'];
const LISTS = [
  `רשימת הטלפונים של הכיתה\n${glued(27, (i) => `${['דנה', 'אורי', 'מאיה'][i % 3]}+052-${3456789 + i * 4321}`)}`,
  `מילים לשיעור אנגלית\n${glued(45, (i) => PAIRS[i % 5])}`,
  `המחירים שלנו לקיץ\n${glued(36, (i) => `${['חולצה', 'כובע', 'תיק', 'נעליים'][i % 4]}-${25 + i * 5}₪`)}`,
  `תשובות למבחן\n${glued(62, (i) => `${i + 1}${'אבגד'[(i * 3) % 4]}`)}`,
  `מילים לשיעור אנגלית\n${glued(200, (i) => PAIRS[i % 5])}`,
  `قائمة الصف الأول\n${glued(200, (i) => ['tree=شجرة', 'car=سيارة', 'milk=حليب', 'door=باب', 'moon=قمر'][i % 5])}`
];
const BILINGUAL = [
  'שלום hello עולם, נפגש ב-5:30 ביום 24.12.2024 😀 [האתר שלי](https://x.example/חדשות/2024) תודה!',
  'مرحبا hello بالعالم، رقمي ١٢٣٤ أو 5678 (GitHub) و**bold كلمة** 😀 https://x.example/مرحبا?a=1',
  'an english line with שלום עולם and مرحبا بالعالم inside, then 42.',
  '# ה-API של ה-SDK\n- ראשון first\n- ثاني second\n\n> א.ב.ג ארה"ב צה"ל',
  '\u200fשלום\u200f \u202a+972-50-123-4567\u202c \u2067עולם\u2069 end',
  fill('שלום hello עולם 2024, ב-5:30 ', 2900),
  fill('כתבה https://he.site.example/חדשות/2024/05/כתבה-מספר-12345?a=whatsapp\n', 4000),
  'שלום לכולם\nא=1,ב=2,ג=3,ד=4,ה=5,ו=6,ז=7,ח=8,ט=9\n#ישראל#israel#אהבה#love#מוזיקה#music#תלאביב#telaviv#קיץ#summer#ים#beach#חברים#friends#אוכל#food#טיול#trip'
];
const block = (md, i) => ({
  id: `tttttttt${100 + i}`, kind: 'text', col: 1 + (i % 2) * 8, row: 1 + 4 * Math.floor(i / 2), w: 8, h: 4, phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '',
  font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', md, file: 0, bg: 0
});
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};

async function open(browser, phone, textSize, blocks, cols = 16) {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 }, hasTouch: phone, isMobile: phone, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript((size) => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    localStorage.setItem('settings.textSize', String(size));
  }, textSize);
  const host = new URL(BASE).host;
  await context.routeWebSocket(/.*/, () => {});
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const doc = { cols, pcols: 3, blocks, changed: false, followers: 3, joined: null, avatar: null, socials: { layout: 'row', size: 'medium', links: [] } };
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    if (p === '/api/me') return json({ id: '00000000-0000-0000-0000-000000000001', name: NAME, renamed_at: null, has_password: true, held: [], oauth_verified: true });
    if (p === `/api/users/${NAME}`) return json({ name: NAME, bio: 'words', verified: true, avatar: null, presence: 'online', followers: 3 });
    if (p === `/api/users/${NAME}/about-blocks/presets`) return json([null, null, null]);
    if (p === `/api/users/${NAME}/about-blocks` || p === `/api/users/${NAME}/about-blocks/draft`) return json(doc);
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (['/api/following', '/api/groups', '/api/dms'].includes(p)) return json([]);
    return json(null, req.method() === 'GET' ? 404 : 403);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  return { context, page };
}

const PLACES = {
  public: async (page, last) => {
    await page.goto(`${BASE}/about-me/${NAME}`, { waitUntil: 'domcontentloaded' });
    await page.locator(`#about-${NAME}-${last}`).waitFor({ state: 'attached' });
    return `#about-${NAME}`;
  },
  editor: async (page, last) => {
    await page.goto(`${BASE}/profile/${NAME}`, { waitUntil: 'domcontentloaded' });
    await page.locator('#about-edit').click();
    await page.locator(`#about-canvas [data-block="${last}"]`).waitFor({ state: 'attached' });
    return '#about-canvas';
  }
};

const letters = (page, root) =>
  page.evaluate((where) => {
    const out = [];
    const walk = document.createTreeWalker(document.querySelector(where), NodeFilter.SHOW_TEXT);
    for (let t = walk.nextNode(); t; t = walk.nextNode()) {
      if (!t.data.trim() || !t.parentElement.closest('.about-md')) continue;
      const marks = [];
      let boxes = 0;
      let base = 14;
      for (let el = t.parentElement; el && !el.matches('.about-md'); el = el.parentElement) {
        if (el.dataset.size) {
          marks.push(el.dataset.size);
          if (getComputedStyle(el).display !== 'contents') boxes += 1;
        }
        if (el.matches('h2')) base = 16;
      }
      out.push({ px: parseFloat(getComputedStyle(t.parentElement).fontSize), marks, boxes, base });
    }
    return out;
  }, root);

const drawn = (page, root) =>
  page.evaluate((where) => {
    const order = (el) => {
      const out = [];
      const from = el.getBoundingClientRect();
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let t = walk.nextNode(); t; t = walk.nextNode())
        for (let i = 0; i < Math.min(t.length, 200); i += 1) {
          range.setStart(t, i);
          range.setEnd(t, i + 1);
          const r = range.getBoundingClientRect();
          out.push(`${Math.round(r.x - from.x)},${Math.round(r.y - from.y)}`);
        }
      return out.join(' ');
    };
    return [...document.querySelectorAll(`${where} .about-md`)].map((el) => {
      const parts = [...el.querySelectorAll('p,h2,h3,li,blockquote')];
      const typed = parts.filter((part) => getComputedStyle(part).unicodeBidi === 'isolate-override').length;
      const cuts = el.querySelectorAll('wbr').length + el.textContent.split('\u200b').length - 1;
      if (typed) return { typed, cuts, same: false };
      const before = order(el);
      const plain = el.cloneNode(true);
      for (const part of plain.querySelectorAll('*')) part.style.unicodeBidi = part.matches('p,h2,h3,li,blockquote,ul,ol') ? 'isolate' : 'normal';
      el.replaceWith(plain);
      const same = order(plain) === before;
      plain.replaceWith(el);
      return { typed, cuts, same };
    });
  }, root);

const LONG_RUNS = [
  'https://docs.example.org/traffic/cheap/first/workflow/size/index.html?filter=configuration%20map%20offline%20notification&profile=offline-hotel-finance&offset=20&file=flower_official_offer_city_red.pdf&token=fa7cfc9f3485f24104a21221d27b2322fe798f39684c9975a25f397410169b0a#size-guide-cheap',
  fill('office/first/profile-waffle_fjord?', 400),
  fill('office/first/profile-waffle_fjord?', 2048),
  fill('=', 250),
  fill('السلام عليكم لا الله '.replaceAll(' ', ''), 1000),
  fill('to\u00a0find\u00a0offers\u00a0', 1000),
  `[${fill('fifty-flowers+offline/', 600)}](https://x.example)`
];

const PROSE = fill('We walked along the river until the rain came, and then we ran home. My sister made tea while I looked for a dry shirt. ', 500);
const ARABIC = fill('ذهبت مع أصدقائي إلى السوق صباح اليوم واشترينا كتبا جديدة وبعض الفواكه، ثم رجعنا إلى البيت. ', 3000);
const KEY = Array.from({ length: 9000 }, (_, i) => 'k7Qx2ZpL9mB4'[(i * i + (i >> 3)) % 12]).join('');

async function wordsByLongRuns(browser, phone, place) {
  const slim = !phone || place === 'editor';
  const key = `${PROSE}\n\nmy key: ${KEY.slice(0, slim ? 3000 : 9000)}`;
  const { context, page } = await open(
    browser,
    phone,
    100,
    Array.from({ length: 32 }, (_, i) => ({ ...block(i < 16 ? key : ARABIC, i), row: 1 + 4 * Math.floor(i / 8), ...(i < 16 ? { col: 1 + (i % 8) * 4, w: 4 } : { col: 1 + (i % 8) * 3, w: 3 }) })),
    32
  );
  try {
    const root = await PLACES[place](page, block('', 31).id);
    await page.evaluate(() => document.fonts.ready);
    const { split, cuts } = await page.evaluate((where) => {
      const halves = (el) => {
        const out = [];
        for (const p of el.querySelectorAll('p')) {
          const spots = [];
          const walk = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
          while (walk.nextNode()) for (let i = 0; i < walk.currentNode.length; i += 1) if (walk.currentNode.data[i] !== '\u200b') spots.push([walk.currentNode, i]);
          const text = spots.map(([node, i]) => node.data[i]).join('');
          const range = document.createRange();
          for (const word of text.matchAll(/\S+/g)) {
            if (word[0].length > 14) continue;
            const tops = [word.index, word.index + word[0].length - 1].map((i) => {
              range.setStart(...spots[i]);
              range.setEnd(spots[i][0], spots[i][1] + 1);
              return range.getBoundingClientRect().top;
            });
            if (Math.abs(tops[0] - tops[1]) > 8) out.push(word[0]);
          }
        }
        return out;
      };
      const split = new Set();
      let cuts = 0;
      for (const el of [...document.querySelectorAll(`${where} .about-md`)].filter((_, i) => i % 8 === 0)) {
        cuts += el.querySelectorAll('wbr').length + el.textContent.split('\u200b').length - 1;
        const seen = halves(el);
        const uncut = el.cloneNode(true);
        for (const p of uncut.querySelectorAll('p')) p.textContent = p.textContent.replaceAll('\u200b', '');
        el.replaceWith(uncut);
        const wide = new Set(halves(uncut));
        uncut.replaceWith(el);
        for (const word of seen) if (!wide.has(word)) split.add(word);
      }
      return { split: [...split], cuts };
    }, root);
    expect(cuts > 100, `the long runs have only ${cuts} places to break`);
    expect(split.length === 0, `words are cut over two lines: ${split.slice(0, 5).join(', ')}`);
  } finally {
    await context.close();
  }
}

async function longRuns(browser, phone, place) {
  const texts = [...LONG_RUNS, nest(['2xl', '2xl', '2xl'], fill('office/first/', 9900))];
  const { context, page } = await open(browser, phone, 100, texts.map(block));
  try {
    const root = await PLACES[place](page, block('', texts.length - 1).id);
    await page.evaluate(() => document.fonts.ready);
    const seen = await page.evaluate((where) => {
      const spots = (el) => {
        const out = [];
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const range = document.createRange();
        for (let t = walk.nextNode(); t; t = walk.nextNode())
          for (let i = 0; i < t.length; i += 1) {
            range.setStart(t, i);
            range.setEnd(t, i + 1);
            const r = range.getBoundingClientRect();
            out.push(`${r.x.toFixed(1)},${r.y.toFixed(1)},${r.width.toFixed(1)}`);
          }
        return out.join(' ');
      };
      return [...document.querySelectorAll(`${where} .about-md`)].map((el) => {
        const plain = el.cloneNode(true);
        for (const word of plain.querySelectorAll('[data-cut]')) word.replaceWith(...word.childNodes);
        plain.normalize();
        const walk = document.createTreeWalker(plain, NodeFilter.SHOW_TEXT);
        let texts = 0;
        while (walk.nextNode()) texts += walk.currentNode.data.split('\u200b').length;
        const cut = el.cloneNode(true);
        for (const part of cut.querySelectorAll('wbr')) part.remove();
        cut.normalize();
        const before = spots(el);
        const words = el.textContent;
        el.replaceWith(cut);
        const same = spots(cut) === before && cut.textContent === words;
        cut.replaceWith(el);
        return { texts, same };
      });
    }, root);
    expect(seen.length === texts.length, `${seen.length} texts drawn`);
    const last = seen.pop();
    seen.forEach((t, i) => expect(t.same && t.texts === 1, `long run ${i} is ${t.texts} texts${t.same ? '' : ' and drawn differently'}`));
    expect(last.texts > 100, `a run of 9900 loud letters is ${last.texts} texts`);
  } finally {
    await context.close();
  }
}

const SONGS = Array.from({ length: 55 }, (_, i) => `## my favourite songs ${i}\n${fill('- three short words\n- a longer line of a song\n', 1200)}`);

async function longPage(browser, phone) {
  const { context, page } = await open(browser, phone, 100, SONGS.map((md, i) => ({ ...block(md, i), row: 1 + 2 * Math.floor(i / 2), h: 2 })));
  try {
    const enter = () => PLACES.public(page, block('', SONGS.length - 1).id);
    await enter();
    const bottom = () => page.evaluate(() => Math.round(document.documentElement.scrollHeight - innerHeight - scrollY));
    if (phone) await page.evaluate(() => scrollTo(0, 1e9));
    else await page.keyboard.press('End');
    await page.waitForFunction(() => document.documentElement.scrollHeight - innerHeight - scrollY <= 1, null, { timeout: 6000 }).catch(() => {});
    await page.waitForTimeout(300);
    expect((await bottom()) <= 1, `the end is ${await bottom()}px further down`);
    const thrown = await page.evaluate(async () => {
      let most = 0;
      for (let i = 0; i < 60 && scrollY > 0; i += 1) {
        const line = [...document.querySelectorAll('.about-md li')].find((li) => li.getBoundingClientRect().top > innerHeight * 0.4);
        const was = line.getBoundingClientRect().top;
        const from = scrollY;
        scrollBy({ top: -400, behavior: 'instant' });
        await new Promise((done) => requestAnimationFrame(() => setTimeout(done, 40)));
        const moved = line.getBoundingClientRect().top - was;
        if (from > 400) most = Math.max(most, Math.abs(moved - 400));
      }
      return Math.round(most);
    });
    expect(thrown <= 1, `the text moves ${thrown}px under the reader`);
    const spot = () =>
      page.evaluate(() => {
        const cell = [...document.querySelectorAll('[data-kind]')].find((el) => el.getBoundingClientRect().bottom > innerHeight * 0.4);
        return `${cell.id} at ${Math.round(cell.getBoundingClientRect().top)}`;
      });
    await page.evaluate(() => scrollTo({ top: 9000, behavior: 'instant' }));
    await page.waitForTimeout(800);
    const before = await spot();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator(`#about-${NAME}-${block('', SONGS.length - 1).id}`).waitFor({ state: 'attached' });
    await page.waitForTimeout(1200);
    await page.evaluate(() => scrollTo({ top: 9000, behavior: 'instant' }));
    await page.waitForTimeout(800);
    const after = await spot();
    expect(after === before, `after a reload the same height shows ${after}, not ${before}`);
  } finally {
    await context.close();
  }
}

async function oddWaits(browser, phone) {
  const texts = ['ordinary words '.repeat(600), fill('W'), fill('- three short words\n'), fill('aא')];
  const { context, page } = await open(browser, phone, 100, texts.map(block));
  try {
    await PLACES.public(page, block('', texts.length - 1).id);
    const seen = await page.evaluate(() =>
      [...document.querySelectorAll('[data-kind]')].map((cell) => {
        const { contentVisibility, containIntrinsicHeight } = getComputedStyle(cell);
        cell.style.contentVisibility = 'visible';
        return [contentVisibility, Number.parseFloat(containIntrinsicHeight.replace('auto', '')) / cell.querySelector('.about-md').getBoundingClientRect().height];
      })
    );
    const want = 'visible auto visible auto';
    expect(seen.map(([how]) => how).join(' ') === want, `the blocks are ${seen.map(([how]) => how).join(' ')}`);
    for (const i of [1, 3]) expect(seen[i][1] > 0.6 && seen[i][1] < 1.7, `waiting block ${i} is guessed ${seen[i][1]} times its height`);
  } finally {
    await context.close();
  }
}

const EMOJI = [[0x1f54a, 0x1f385], [0x1f1e6, 0x7d5], [0x1f3fb], [0x65b, 0x3000], [0x1f34b, 0x1f3ff], [0x1f54a, 0x1f385, 0x2764], [0x1f54a, 0x1f385, 0x2600], [0x1f54a, 0x1f385, 0x2764, 0x1f54a, 0x2764]].map((codes) => String.fromCodePoint(...codes));
const BESIDE_PLAIN = 2000;
const PLAIN = 'ordinary words';
const HEAVY = {
  [PLAIN]: [fill('ordinary words '), 12],
  ...Object.fromEntries(EMOJI.map((unit, i) => [`emoji row ${i + 1}`, [unit.repeat(Math.floor(9900 / unit.length)), 12, BESIDE_PLAIN, true]])),
  'burmese letters': ['က'.repeat(9900), 60],
  'arabic letters': ['ب'.repeat(5000), 12],
  'loud letters': [nest(['2xl', '2xl', '2xl'], 'W'.repeat(9900)), 60],
  'thai letters': ['ก'.repeat(9900), 60],
  'one-letter items': [fill('- a\n'), 60],
  'short headings': [fill('# W\n'), 12, FREEZE_MOST, false, { width: 800, text: 125 }],
  'arabic and latin letters': [fill('سa'), 6, 2500],
  'arabic letters and digits': [fill("س1'"), 6, 2500],
  'hebrew and latin letters': [fill('אa'), 6, 2500],
  'hebrew and arabic letters': [fill('בا', 4900), 40, 2500],
  'latin letters with a mark of another script': [fill('a\u1712'), 6, 2500],
  'latin letters with burmese marks': [fill('a\u102b'), 6, 2500],
  'burmese marks alone': [fill('\u102b'), 6, 2500],
  'balinese marks alone': [fill('\u1b44'), 6, 2500],
  'fewer balinese marks': [fill('\u1b44', 3333), 3, 2500],
  'balinese letters with two marks': [fill('\u1b13\u1b44\u1b44'), 6, 2500],
  'javanese marks alone': [fill('\ua9c0'), 6, 2500],
  'closing signs': [fill('\uff60', 5000), 6, 2500],
  'latin letters with full-width spaces': [fill('W\u3000'), 60],
  'words with full-width spaces': [fill('music\u3000and\u3000art\u3000', 4900), 60, 2500],
  'hebrew and latin words with commas': [fill('שלום, hello, עולם, world, '), 60, 2500],
  'arabic and latin letters with commas': [fill('ب, a, '), 60, 2500],
  'one glued list with spaces': [fill(`${fill('tree=עץ,', 500)} `), 1, 1000],
  'hebrew hyphens in chinese text': [fill('字־', 4900), 60, 2500],
  'thai and hebrew letters': [fill('กא '), 60],
  'glued hebrew and latin lists with spaces': [fill(`${glued(60, (i) => PAIRS[i % 5])} `), 6, 2500],
  'glued arabic and latin runs with spaces': [fill(`${'سa'.repeat(100)} `), 6, 2500],
  'hindi letters with separators': [fill(`${'क\u180e'.repeat(200)} `), 6],
  'latin letters with an accent and a word joiner': [fill('a\u0301\u034f\u2060'), 1, 1000],
  'chinese signs with a half mark': [fill('字\ufe20天\ufe20文\ufe20', 9600), 1, 1000],
  'khmer letters with joiners': [fill(`${'ក\u200d'.repeat(200)} `), 40, 2500],
  'arabic letters with stars': [fill(`${'★ب'.repeat(200)} `), 12],
  'tibetan dots': [fill('\u0f0b'), 40, 2500]
};

const awake = async (page, when) => {
  const ready = () => {
    const texts = [...document.querySelectorAll('.about-md')];
    return texts.length > 0 && texts.every(({ style }) => ['display', 'content-visibility'].every((name) => style.getPropertyValue(name) === ''));
  };
  await page.waitForFunction(ready).catch(() => {
    throw new Error(`a text stays hidden ${when}`);
  });
};

async function freezes(browser, phone) {
  let plain = 0;
  for (const [what, [md, count, most = FREEZE_MOST, beside, thin]] of Object.entries(HEAVY).filter(([what]) => what === PLAIN || new RegExp(process.env.HEAVY || '').test(what))) {
    const slim = !phone && (count === 60 || Boolean(thin));
    const place = (i) => (slim ? { col: 1 + (i % 30), row: 1 + 4 * Math.floor(i / 30), w: 1, h: 4, pad: 0 } : { col: 1, row: 1 + 2 * i, w: 16, h: 2 });
    const { context, page } = await open(browser, phone, (slim && thin?.text) || 100, Array.from({ length: count }, (_, i) => ({ ...block(md, i), ...place(i) })), slim ? 32 : 16);
    try {
      if (slim && thin) await page.setViewportSize({ width: thin.width, height: 800 });
      await page.addInitScript(() => {
        let last = performance.now();
        window.frozen = 0;
        setInterval(() => {
          const now = performance.now();
          window.frozen = Math.max(window.frozen, now - last);
          last = now;
        }, 10);
      });
      await page.goto(`${BASE}/about-me/${NAME}`, { waitUntil: 'commit' });
      await page.waitForFunction((id) => document.getElementById(id), `about-${NAME}-${block('', count - 1).id}`);
      await page.waitForTimeout(300);
      await page.evaluate(async () => {
        for (const part of [0.3, 0.6, 1, 0]) {
          scrollTo({ top: document.documentElement.scrollHeight * part, behavior: 'instant' });
          await new Promise((done) => setTimeout(done, 50));
        }
      });
      const ms = Math.round(await page.evaluate(() => window.frozen));
      if (what === PLAIN) plain = ms;
      const limit = most + (beside ? plain : 0);
      console.log(`time ${ENGINE} ${phone ? 'phone' : 'desktop'} public: ${what}: ${ms} ms, limit ${limit} ms`);
      expect(ms < limit, `${what} freeze the page for ${ms} ms`);
      if (!slim) continue;
      await awake(page, `in ${what}`);
      const { width, height } = page.viewportSize();
      await page.setViewportSize({ width: width - 40, height });
      await page.waitForTimeout(300);
      await awake(page, `in ${what} after a change of width`);
    } finally {
      await context.close();
    }
  }
}

async function directions(browser, phone, place) {
  const run = async (texts) => {
    const { context, page } = await open(browser, phone, 100, texts.map(block));
    try {
      const start = Date.now();
      const root = await PLACES[place](page, block('', texts.length - 1).id);
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      return { ms: Date.now() - start, seen: await drawn(page, root) };
    } finally {
      await context.close();
    }
  };
  const tangled = await run(TANGLED);
  expect(tangled.seen.length === TANGLED.length, `${tangled.seen.length} tangled texts drawn`);
  tangled.seen.forEach((t, i) => expect(t.typed === 0 && t.same, `tangled text ${i} changed its order`));
  expect(tangled.ms < 20000, `the tangled page took ${tangled.ms} ms`);
  const ordinary = [...BILINGUAL, ...LISTS];
  const bilingual = await run(ordinary);
  expect(bilingual.seen.length === ordinary.length, `${bilingual.seen.length} bilingual texts drawn`);
  bilingual.seen.forEach((t, i) => expect(t.typed === 0 && t.same && t.cuts === 0, `bilingual text ${i} is drawn with ${t.cuts} cuts, ${t.same ? 'same' : 'another'} order`));
}

async function enterInDeepMarks(browser, phone) {
  const { context, page } = await open(browser, phone, 100, [block(nest(Array(6).fill('lg'), 'hello') + '\nafter', 0)]);
  try {
    const { id } = block('', 0);
    await PLACES.editor(page, id);
    await page.locator(`#about-canvas [data-block="${id}"] > [role=button]`).focus();
    await page.keyboard.press('Enter');
    const what = `#about-modal-ink-${id}-md`;
    await page.locator(what).waitFor();
    await page.evaluate((where) => {
      const el = document.querySelector(where);
      el.focus();
      const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode();
      getSelection().collapse(text, text.length);
    }, what);
    await page.keyboard.press('Enter');
    await page.keyboard.type('one');
    const lines = (await page.locator(what).innerText()).split('\n').map((l) => l.replace(/\u200b/g, '').trim()).filter(Boolean);
    expect(lines.join('|') === 'hello|one|after', `the lines are ${lines.join('|')}`);
  } finally {
    await context.close();
  }
}

const twoLines = (marks) => `${nest(marks, 'cat **bold** and [link](https://x.example)')}\n${nest(marks, 'second line')}`;
const steps = (n, left, right) => Array.from({ length: n }, (_, i) => ['xs', 'sm', 'lg', 'xl', '2xl'][i % 5]).reduceRight((inner, m) => `${left} {${m}|${inner}} ${right}`, 'z');
const PIECES = [
  `${steps(31, 'a', 'b')} `.repeat(6),
  `${steps(8, 'one', 'two')} `.repeat(24),
  `${steps(31, 'a', 'b')}\n`.repeat(6),
  `# ${steps(31, 'a', 'b')} ${steps(31, 'a', 'b')}\n- ${`${steps(16, 'a **b**', '[c](https://x.example)')} `.repeat(6)}`,
  nest(Array(4).fill('xl'), 'a **b** '.repeat(300)),
  nest(Array(8).fill('sm'), 'a *b* '.repeat(300))
];
const NESTED = [4, 5, 8, 16, 32].flatMap((n) => [
  twoLines(Array(n).fill('xl')),
  twoLines(Array.from({ length: n }, (_, i) => ['2xl', 'sm', 'xl', 'xs', 'lg'][i % 5])),
  `one ${nest(Array(n - 1).fill('lg'), `two **{xl|three}** four`)} five\n**${nest(Array(n).fill('lg'), 'six')}**`
]).concat(PIECES);

const TITLE = 'the river sleeps and we go home again with bread and milk in the morning ';
const TITLES = [
  `# {2xl|${TITLE.repeat(3).trim()}}`,
  `# {lg|${TITLE.repeat(5).trim()}}`,
  `### {xl|${TITLE.repeat(5).trim()}}`,
  `# ${nest(['2xl', '2xl'], TITLE.repeat(2).trim())}`,
  `### ${nest(['2xl', 'sm', '2xl'], TITLE.repeat(2).trim())}`,
  `# ${nest(Array(4).fill('xl'), TITLE.repeat(2).trim())}`,
  `# we say **{2xl|${TITLE.repeat(2).trim()}}** and [{xl|${TITLE.trim()}}](https://x.example)`
];

async function linesApart(browser, phone, textSize, place, texts) {
  const { context, page } = await open(browser, phone, textSize, texts.map((md, i) => ({ ...block(md, i), col: 1, row: 1 + 7 * i, w: 16, h: 7 })));
  try {
    const root = await PLACES[place](page, block('', texts.length - 1).id);
    await page.evaluate(() => document.fonts.ready);
    const seen = await page.evaluate((where) => {
      const pen = document.createElement('canvas').getContext('2d');
      return [...document.querySelectorAll(`${where} .about-md`)].map((el) => {
        const parts = [];
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const range = document.createRange();
        for (let t = walk.nextNode(); t; t = walk.nextNode()) {
          if (!t.data.trim()) continue;
          const { fontStyle, fontWeight, fontSize, fontFamily } = getComputedStyle(t.parentElement);
          pen.font = `${fontStyle} ${fontWeight} ${fontSize} ${fontFamily}`;
          const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = pen.measureText('x');
          range.selectNodeContents(t);
          for (const { width, height, top, bottom } of range.getClientRects()) if (width > 0.5) parts.push({ base: top + (height * up) / (up + down), top, bottom });
        }
        const lines = [];
        for (const part of parts.sort((a, b) => a.base - b.base)) {
          const line = lines.at(-1);
          if (line && part.base - line.base < 3) Object.assign(line, { top: Math.min(line.top, part.top), bottom: Math.max(line.bottom, part.bottom) });
          else lines.push(part);
        }
        return { lines: lines.length, over: Math.max(0, ...lines.slice(1).map((line, i) => lines[i].bottom - line.top)) };
      });
    }, root);
    expect(seen.length === texts.length, `${seen.length} texts drawn`);
    seen.forEach((t, i) => expect(t.lines > 1 && t.over <= 1, `text ${i} has ${t.lines} lines, one lies ${Math.round(t.over)}px over the next`));
  } finally {
    await context.close();
  }
}

(async () => {
  const browser = await playwright[ENGINE].launch();
  let failed = 0;
  for (const phone of [true, false])
    for (const textSize of [100, 125])
      for (const [place, enter] of Object.entries(PLACES))
        for (const [what, texts] of [['hostile', TEXTS], ['ordinary', ORDINARY]]) {
          const name = `${ENGINE} ${phone ? 'phone' : 'desktop'} text ${textSize} ${place}: ${what}`;
          const { context, page } = await open(browser, phone, textSize, texts.map(block));
          try {
            const root = await enter(page, block('', texts.length - 1).id);
            const seen = await letters(page, root);
            const scale = textSize / 100;
            expect(seen.length >= texts.length, `${seen.length} texts drawn`);
            const top = Math.max(...seen.map((l) => l.px));
            expect(top <= CEILING * scale + 0.01, `a letter is ${top}px`);
            expect(seen.every((l) => l.boxes <= 3), 'a letter sits in more than three size boxes');
            if (what === 'hostile') expect(top >= CEILING * scale - 0.01, `the largest letter is only ${top}px`);
            else
              for (const l of seen) {
                const want = l.marks.reduce((px, m) => px * FACTOR[m], l.base * scale);
                expect(l.boxes === l.marks.length && Math.abs(l.px - want) < 0.01, `${l.marks.join(' in ')} is ${l.px}px, not ${want}px`);
              }
            console.log(`ok   ${name}`);
          } catch (err) {
            failed += 1;
            console.log(`FAIL ${name}: ${err.message.split('\n')[0]}`);
          }
          await context.close();
        }
  for (const phone of [true, false])
    for (const textSize of [100, 125])
      for (const place of Object.keys(PLACES))
        for (const [what, texts] of [['nested sizes', NESTED], ['headings in larger sizes', TITLES]]) {
          const name = `${ENGINE} ${phone ? 'phone' : 'desktop'} text ${textSize} ${place}: lines of ${what} stay apart`;
          try {
            await linesApart(browser, phone, textSize, place, texts);
            console.log(`ok   ${name}`);
          } catch (err) {
            failed += 1;
            console.log(`FAIL ${name}: ${err.message.split('\n')[0]}`);
          }
        }
  for (const phone of [true, false]) {
    const name = `${ENGINE} ${phone ? 'phone' : 'desktop'}: enter inside deep marks starts a line`;
    try {
      await enterInDeepMarks(browser, phone);
      console.log(`ok   ${name}`);
    } catch (err) {
      failed += 1;
      console.log(`FAIL ${name}: ${err.message.split('\n')[0]}`);
    }
  }
  for (const phone of [true, false])
    for (const place of Object.keys(PLACES)) {
      const name = `${ENGINE} ${phone ? 'phone' : 'desktop'} ${place}: letters of two directions`;
      try {
        await directions(browser, phone, place);
        console.log(`ok   ${name}`);
      } catch (err) {
        failed += 1;
        console.log(`FAIL ${name}: ${err.message.split('\n')[0]}`);
      }
    }
  for (const phone of [true, false])
    for (const place of Object.keys(PLACES)) {
      const name = `${ENGINE} ${phone ? 'phone' : 'desktop'} ${place}: long addresses and words stay whole`;
      try {
        await longRuns(browser, phone, place);
        await wordsByLongRuns(browser, phone, place);
        console.log(`ok   ${name}`);
      } catch (err) {
        failed += 1;
        console.log(`FAIL ${name}: ${err.message.split('\n')[0]}`);
      }
    }
  for (const phone of [true, false])
    for (const [what, run] of [['a long page of lists stays still', longPage], ['only blocks that take long wait', oddWaits], ['heavy texts do not freeze the page', freezes]]) {
      const name = `${ENGINE} ${phone ? 'phone' : 'desktop'} public: ${what}`;
      try {
        await run(browser, phone);
        console.log(`ok   ${name}`);
      } catch (err) {
        failed += 1;
        console.log(`FAIL ${name}: ${err.message.split('\n')[0]}`);
      }
    }
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
