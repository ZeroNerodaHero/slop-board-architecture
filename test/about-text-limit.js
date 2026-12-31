const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINE = process.env.ENGINE || 'chromium';
const ONLY = new RegExp(process.env.ONLY || '');
const UID = '00000000-0000-0000-0000-000000000001';
const MAX = 10000;
const FIRST = 'tttttttttt1';
const SECOND = 'tttttttttt2';
const block = (id, col, md) => ({
  id, kind: 'text', col, row: 1, w: 8, h: 4, phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '',
  font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', md, file: 0, bg: 0
});
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const until = async (cond, what) => {
  for (let i = 0; i < 200; i += 1) {
    if (await cond()) return;
    await wait(50);
  }
  throw new Error(`never: ${what}`);
};
const box = (id) => `#about-modal-ink-${id}-md`;
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

async function open(browser, phone, md) {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 }, hasTouch: phone, isMobile: phone, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  const host = new URL(BASE).host;
  await context.routeWebSocket(/.*/, () => {});
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const live = { cols: 16, pcols: 3, blocks: Array.isArray(md) ? md : [typeof md === 'string' ? block(FIRST, 1, md) : { ...block(FIRST, 1, ''), ...md }, block(SECOND, 9, 'second')] };
  const api = { draft: live, saves: 0, refused: 0, hrefs: [] };
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    const page = (doc, changed) => ({ ...doc, changed, followers: 3, joined: null, avatar: null, socials: { layout: 'row', size: 'medium', links: [] } });
    if (p === '/api/me') return json({ id: UID, name: 'billy', renamed_at: null, has_password: true, held: [], oauth_verified: true });
    if (p === '/api/users/billy') return json({ name: 'billy', bio: 'words', verified: true, avatar: null, presence: 'online', followers: 3 });
    if (p === '/api/users/billy/about-blocks' && req.method() === 'PUT') {
      const { blocks, cols, pcols } = req.postDataJSON();
      if (blocks.some((b) => ![b.title, b.sub, b.md, b.href].every((text) => text.isWellFormed()))) {
        api.refused += 1;
        return json({ error: 'bad json body' }, 400);
      }
      api.saves += 1;
      api.hrefs.push(blocks.find((b) => b.id === FIRST)?.href);
      api.draft = { blocks: blocks.map((b) => ({ ...b, md: [...b.md].slice(0, MAX).join('').trimEnd() })), cols, pcols };
      return json(page(api.draft, true));
    }
    if (p === '/api/users/billy/about-blocks/publish') {
      const { blocks, cols, pcols } = req.postDataJSON();
      Object.assign(live, { blocks, cols, pcols });
      Object.assign(api, { draft: live, published: true });
      return json(page(live, false));
    }
    if (p === '/api/users/billy/about-blocks/draft') return json(page(api.draft, api.draft !== live));
    if (p === '/api/users/billy/about-blocks/presets') return json([null, null, null]);
    if (p === '/api/users/billy/about-blocks') return json(page(live, false));
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (['/api/following', '/api/groups', '/api/dms'].includes(p)) return json([]);
    return json(null, req.method() === 'GET' ? 404 : 403);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const at = { context, page, api, phone };
  await enter(at);
  return at;
}

async function enter({ page }) {
  await page.goto(`${BASE}/profile/billy`, { waitUntil: 'domcontentloaded' });
  await page.locator('#about-edit').click();
  await page.locator(`#about-canvas [data-block="${FIRST}"]`).waitFor();
}

async function edit({ page }, id, from = -1, to = from) {
  if (!(await page.locator(box(id)).count())) {
    if (await page.locator('#about-modal-close').count()) await page.locator('#about-modal-close').click();
    await page.locator(`#about-canvas [data-block="${id}"] > [role=button]`).focus();
    await page.keyboard.press('Enter');
  }
  await page.locator(box(id)).first().waitFor();
  await page.evaluate(([what, start, end]) => {
    const el = document.querySelector(what);
    el.focus();
    const spot = (n) => {
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let last = [el, el.childNodes.length];
      for (let t = walk.nextNode(); t; t = walk.nextNode()) {
        last = [t, t.length];
        if (n >= 0 && n <= t.length) return [t, n];
        if (n >= 0) n -= t.length;
      }
      return last;
    };
    getSelection().setBaseAndExtent(...spot(start), ...spot(end));
  }, [box(id), from, to]);
}

const paste = ({ page }, id, text) =>
  page.evaluate(([what, words]) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', words);
    document.querySelector(what).dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
  }, [box(id), text]);

const reads = ({ page }, id, how, text) =>
  page.evaluate(([what, type, words]) => {
    const el = document.querySelector(what);
    const real = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
    let count = 0;
    Object.defineProperty(el, 'innerHTML', { configurable: true, set: real.set, get() {
      count += 1;
      return real.get.call(this);
    } });
    const data = new DataTransfer();
    data.setData('text/plain', words);
    const init = { bubbles: true, cancelable: true };
    el.dispatchEvent(type === 'paste' ? new ClipboardEvent('paste', { ...init, clipboardData: data }) : new InputEvent('beforeinput', { ...init, inputType: 'insertFromDrop', data: words }));
    delete el.innerHTML;
    return count;
  }, [box(id), how, text]);

const breaks = ({ page }, command, lands = false) =>
  page.evaluate(([name, runs]) => {
    window.broke = [];
    addEventListener('error', (e) => window.broke.push(e.message));
    document.execCommand = function (...args) {
      if (args[0] !== name) return Document.prototype.execCommand.apply(this, args);
      delete document.execCommand;
      if (runs) document.execCommand(...args);
      throw new Error(`${name} broke`);
    };
  }, [command, lands]);

const broke = async ({ page }, command) => {
  const errors = await page.evaluate(() => window.broke);
  expect(errors.length === 1 && errors[0].includes(`${command} broke`), `the errors were ${JSON.stringify(errors)}`);
};

const once = (count) => expect(count > 0 && count <= 2, `the text was read ${count} times`);

const shown = ({ page }, id) =>
  page.evaluate((what) => {
    const el = document.querySelector(what);
    const lines = [...el.querySelectorAll('p,li')].map((p) => p.textContent.replace(/[\u00a0\s]+/g, ' ').replace(/\u200b/g, '').trim()).filter(Boolean);
    const marks = [...el.querySelectorAll('b,strong,i,em,s,strike,a,span[data-size]')].map((m) => m.textContent).filter(Boolean).sort();
    return JSON.stringify([lines.length ? lines : [el.textContent], marks]);
  }, box(id));

const md = ({ api }, id) => api.draft.blocks.find((b) => b.id === id).md;

async function kept(at, id, changed = true) {
  await wait(900);
  if (changed) await until(() => at.api.saves > 0, 'the edit was saved');
  expect(at.api.refused === 0, `${at.api.refused} saves were refused`);
  expect(md(at, id).length <= MAX, `saved ${md(at, id).length} characters`);
  const before = await shown(at, id);
  await enter(at);
  await edit(at, id);
  const after = await shown(at, id);
  expect(before === after, `the screen had ${before.length} characters, a reload shows ${after.length}`);
}

const stands = ({ page }, id) =>
  page.evaluate((what) => {
    const el = document.querySelector(what);
    const s = getSelection();
    const lines = [...el.querySelectorAll('p,li')];
    const spot = (node, offset) => {
      const line = lines.findIndex((one) => one.contains(node));
      if (line < 0) return [line, offset];
      const before = document.createRange();
      before.selectNodeContents(lines[line]);
      before.setEnd(node, offset);
      return [line, before.toString().length, before.cloneContents().querySelectorAll('br').length];
    };
    return { html: el.innerHTML, heights: lines.map((one) => Math.round(one.getBoundingClientRect().height * 10) / 10), caret: [spot(s.anchorNode, s.anchorOffset), spot(s.focusNode, s.focusOffset)] };
  }, box(id));

const same = (now, was, when) => {
  for (const what of ['heights', 'caret', 'html']) {
    const [is, had] = [now, was].map((one) => JSON.stringify(one[what]).slice(0, 160));
    expect(JSON.stringify(now[what]) === JSON.stringify(was[what]), `${when} the ${what} went from ${had} to ${is}`);
  }
};

const publish = async ({ page, api }) => {
  await page.locator('#about-modal-close').click();
  await page.locator('#about-block-modal').waitFor({ state: 'detached' });
  await page.locator('#about-done').click();
  await until(() => api.published, 'the page is published');
  await page.goto(`${BASE}/profile/billy`, { waitUntil: 'domcontentloaded' });
  await page.locator('#about-edit').waitFor();
};

const publicLines = async (at) => {
  await publish(at);
  const text = at.page.locator('.about-md').filter({ hasText: 'abcdefgh' }).locator('p');
  await text.first().waitFor();
  return (await text.allTextContents()).map((line) => line.trim()).filter(Boolean);
};

const words = (n) => 'abcd efgh '.repeat(Math.ceil(n / 10)).slice(0, n - 1) + 'z';
const addresses = (n) => Array.from({ length: n }, (_, i) => `https://x.example/songs/2026/some-long-name-${1000 + i}/listen`).join('\n');
const near = (n, least = 12) => expect(n <= MAX && n > MAX - least, `saved ${n} characters`);

const CUT = 'box is full, the end was left out';
const FULL = 'box is full';
const notice = '#about-box-full';

const paths = (n) => 'C:\\Users\\ann\\notes\\'.repeat(Math.ceil(n / 19)).slice(0, n);

const HEAD = '## head **wolf** end\n\n';
const heading = (free) => HEAD + words(MAX - HEAD.length - free);

const listen = ({ page }, place = notice) =>
  page.evaluate((what) => {
    const line = document.querySelector(what);
    if (!line) throw new Error('there is no place for a notice');
    window.said = [];
    new MutationObserver((all) => {
      for (const one of all) for (const node of one.addedNodes) if (!node.ariaHidden) window.said.push(node.textContent);
    }).observe(line, { childList: true, subtree: true, characterData: true });
  }, place);

const heard = ({ page }, place = notice) => page.locator(place).evaluate((e) => [...e.children].filter((c) => !c.ariaHidden).map((c) => c.textContent).join(''));

const drawn = ({ page }) =>
  page.locator(notice).evaluate((e) => {
    const shows = [...e.children].filter((c) => getComputedStyle(c).opacity === '1');
    return { text: shows.map((c) => c.textContent).join(), lines: Math.round(shows[0].parentElement.offsetHeight / parseFloat(getComputedStyle(e).lineHeight)) };
  });

const draws = async (at, text, most) => {
  const now = await drawn(at);
  expect(now.text === text && now.lines <= most, `it draws ${JSON.stringify(now)}`);
};

const needs = ({ page }) =>
  page.locator(notice).evaluate((e, text) => {
    const probe = e.cloneNode(false);
    probe.removeAttribute('id');
    probe.removeAttribute('role');
    probe.textContent = text;
    Object.assign(probe.style, { position: 'fixed', visibility: 'hidden', width: `${e.getBoundingClientRect().width}px` });
    e.parentElement.append(probe);
    const lines = Math.round(probe.offsetHeight / parseFloat(getComputedStyle(probe).lineHeight));
    probe.remove();
    return lines;
  }, CUT);

const narrow = async (at, lines) => {
  await at.page.locator(notice).evaluate((e, text) => document.fonts.load(`${getComputedStyle(e).fontSize} ${getComputedStyle(e).fontFamily}`, text).then(() => undefined), CUT);
  let width = 325;
  let now = 0;
  while (now < lines && width > 200) {
    width -= 5;
    await at.page.setViewportSize({ width, height: 640 });
    await wait(200);
    now = await needs(at);
  }
  expect(now === lines, `the full words need ${now} lines at ${width} px, not ${lines}`);
  return width;
};

const roomy = async (at) => {
  const now = await needs(at);
  expect(now <= 2, `the full words need ${now} lines where there should be room`);
};

const textSize = async (at, size) => {
  await at.page.evaluate((n) => localStorage.setItem('settings.textSize', String(n)), size);
  await enter(at);
};

const says = async (at, text, times = 1) => {
  await until(async () => (await heard(at)) === text, `the notice says ${JSON.stringify(text)}`);
  const seen = await at.page.evaluate(([what, id]) => {
    const line = document.querySelector(what);
    const r = line.getBoundingClientRect();
    const head = line.closest('header').getBoundingClientRect();
    const inside = r.top >= head.top && r.bottom <= head.bottom && r.left >= 0 && r.right <= innerWidth;
    const top = document.elementFromPoint(r.right - 4, r.top + r.height / 2);
    return {
      heard: line.getAttribute('role') === 'status' && !line.closest('[aria-hidden]') && line.closest('[role=dialog][aria-modal=true]') !== null,
      shows: !line.textContent || (inside && r.top >= 0 && line.contains(top) && line.scrollWidth <= line.clientWidth + 1),
      typing: document.activeElement === document.querySelector(id),
      look: ((s) => [s.fontSize, s.fontWeight, s.fontFamily === getComputedStyle(document.body).fontFamily].join())(getComputedStyle(line)),
      said: window.said
    };
  }, [notice, box(FIRST)]);
  expect(seen.heard, 'a screen reader does not hear the notice');
  expect(seen.shows, 'the notice is not in sight');
  expect(seen.typing, 'the box lost the focus');
  expect(seen.look === '11px,400,true', `the notice is drawn in ${seen.look}`);
  expect(seen.said.length === times, `it was said ${seen.said.length} times, not ${times}`);
};

const letters = async ({ page }) => (await page.locator(box(FIRST)).textContent()).replace(/\u200b/g, '');

const places = ({ page }) =>
  page.evaluate(() => JSON.stringify([...document.querySelectorAll('#about-block-modal :is(section,header,h2,button,aside,#about-modal-block,#about-modal-face)')].map((e) => {
    const { x, y, width, height } = e.getBoundingClientRect();
    return [e.id, x, y, width, height];
  })));

const LETTERS = ['n', 'ni', 'nih', 'niha', 'nihao', 'nihaom', 'nihaoma'];

async function compose(at, letters, text) {
  const cdp = await at.context.newCDPSession(at.page);
  for (const part of letters) await cdp.send('Input.imeSetComposition', { text: part, selectionStart: part.length, selectionEnd: part.length });
  await cdp.send('Input.insertText', { text });
}

const composeEvents = ({ page }, id, order, letters, text, held = '') =>
  page.evaluate(([what, how, parts, end, start]) => {
    const el = document.querySelector(what);
    let now = start;
    const put = (next) => {
      const s = getSelection();
      if (!s.isCollapsed) s.deleteFromDocument();
      let node = s.anchorNode;
      let from = s.anchorOffset - now.length;
      if (node.nodeType === Node.TEXT_NODE && node.data.slice(Math.max(0, from), s.anchorOffset) !== now) {
        now = '';
        from = s.anchorOffset;
      }
      if (node.nodeType !== Node.TEXT_NODE) {
        const line = node;
        node = document.createTextNode('');
        line.replaceChildren(node);
        from = 0;
      }
      node.replaceData(from, now.length, next);
      s.collapse(node, from + next.length);
      now = next;
    };
    const change = (inputType, data, isComposing, cancelable = false) => {
      const go = el.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable, inputType, data, isComposing }));
      if (go) put(data ?? '');
      return () => go && el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType, data, isComposing }));
    };
    const done = () => el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: end }));
    el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: getSelection().toString() }));
    for (const part of parts) change('insertCompositionText', part, true)();
    if (how === 'firefox') {
      const input = change('insertCompositionText', end, false);
      done();
      input();
      return;
    }
    if (how === 'end first') done();
    change('deleteCompositionText', null, false)();
    change('insertFromComposition', end, false, true)();
    if (how === 'safari') done();
  }, [id.startsWith('#') ? id : box(id), order, letters, text, held]);

const saves = async (at, text) => {
  await kept(at, FIRST);
  expect(md(at, FIRST) === text, `saved ${md(at, FIRST).length} characters, ending ${JSON.stringify(md(at, FIRST).slice(-14))}`);
};

const ordered = (order) => ({
  [`events as in ${order}: a commit over the limit is cut`]: [words(MAX - 5), async (at) => {
    await edit(at, FIRST);
    await composeEvents(at, FIRST, order, LETTERS, '你好吗朋友们');
    await saves(at, `${words(MAX - 5)}你好吗朋友`);
  }],
  [`events as in ${order}: a commit over picked text is cut`]: [words(MAX), async (at) => {
    await edit(at, FIRST, MAX - 9, MAX);
    await composeEvents(at, FIRST, order, LETTERS, '你好吗朋友们一二三四');
    await saves(at, `${words(MAX).slice(0, -9)}你好吗朋友们一二三`);
  }],
  [`events as in ${order}: a commit that fits stays`]: [words(MAX - 5), async (at) => {
    await edit(at, FIRST);
    await composeEvents(at, FIRST, order, LETTERS, '你好吗');
    await saves(at, `${words(MAX - 5)}你好吗`);
  }]
});

const TOP = 'abcdefgh\n\nijkl mnop\n\n';
const topped = (free = 0) => TOP + words(MAX - TOP.length - free);
const filled = `${topped(3)}qrs`;
const EMPTY = 'on an empty line';
const STANDS = { [EMPTY]: 8, 'at the start of a line': 8, 'in the middle of a word': 10, 'at the end of the text': -1 };
const stand = async (at, where) => {
  if (where === EMPTY) {
    await edit(at, FIRST, 8);
    await at.page.keyboard.press('Enter');
  }
  await edit(at, FIRST);
  await at.page.keyboard.type('qrs');
  await edit(at, FIRST, STANDS[where]);
  if (STANDS[where] === 8) await at.page.keyboard.press('ArrowRight');
  await wait(900);
  const { caret, heights } = await stands(at, FIRST);
  expect(heights.length === (where === EMPTY ? 4 : 3) && heights.every((one) => one > 5), `the lines are ${heights}`);
  expect(STANDS[where] !== 8 || `${caret[0]}` === '1,0,0', `the caret is at ${caret[0]}`);
  expect(md(at, FIRST) === filled, `the box is not full, saved ${md(at, FIRST).length}`);
};
const nothing = (refuse, where) => [topped(3), async (at) => {
  await stand(at, where);
  const was = await stands(at, FIRST);
  const { saves: sent } = at.api;
  for (const [when, act] of [['after the refusal', refuse], ['after the next letter', () => at.page.keyboard.type('x')]]) {
    await act(at);
    await wait(300);
    same(await stands(at, FIRST), was, when);
  }
  await wait(900);
  expect(at.api.saves === sent, 'the refusal was saved');
  expect(md(at, FIRST) === filled, `the draft ends in ${md(at, FIRST).slice(-14)}`);
  const lines = await publicLines(at);
  expect(JSON.stringify(lines) === JSON.stringify(filled.split('\n\n')), `the public page has ${JSON.stringify(lines.map((line) => line.slice(-12)))}`);
}];
const REFUSED = {
  'a pasted link': (at) => paste(at, FIRST, 'https://example.com/a-page-of-mine'),
  'pasted lines': (at) => paste(at, FIRST, 'one\ntwo\nthree')
};
const NIHAO = ['n', 'ni'];
const WORDS = {
  'cdp: a composed word': (at) => compose(at, NIHAO, '你'),
  'events as in safari: a composed word': (at) => composeEvents(at, FIRST, 'safari', NIHAO, '你')
};
const TAKEN = {
  [EMPTY]: filled,
  'at the start of a line': filled.replace('\n\n', ''),
  'in the middle of a word': filled.replace('ij', 'i'),
  'at the end of the text': filled.slice(0, -1)
};
const composed = Object.fromEntries(
  Object.entries(WORDS).flatMap(([what, refuse]) =>
    Object.keys(STANDS).flatMap((where) => [
      [`${what} refused ${where} changes nothing`, nothing(refuse, where)],
      [`${what} refused ${where} leaves the next deletion in its place`, [topped(3), async (at) => {
        await stand(at, where);
        await refuse(at);
        await wait(200);
        await at.page.keyboard.press('Backspace');
        await wait(200);
        const lines = await at.page.locator(`${box(FIRST)} p`).count();
        expect(lines === TAKEN[where].split('\n\n').length, `the deletion left ${lines} lines`);
        await wait(700);
        expect(md(at, FIRST) === TAKEN[where], `the draft begins with ${JSON.stringify(md(at, FIRST).slice(0, 24))} and ends in ${md(at, FIRST).slice(-6)}`);
      }]]
    ])
  )
);

const refusals = Object.fromEntries(
  Object.entries(REFUSED).flatMap(([what, refuse]) => Object.keys(STANDS).map((where) => [`${what} refused ${where} changes nothing`, nothing(refuse, where)]))
);

const LINK = '#about-set-href';
const TOO_LONG = 'too long: 500 characters at most';
const NO_START = 'needs http or https';
const SPACED = 'no spaces in the site name';
const BAD_SITE = 'check the site name';
const BAD_PORT = 'check the port';
const NO_SITE = 'add the site name';
const BAD_START = 'check the start';
const TWO_STARTS = 'the start is there twice';
const address = (n, start = 'https://shop.example/item?track=') => `${start}${'k'.repeat(n - start.length - 7)}THE-END`;
const href = ({ api }) => api.draft.blocks.find((b) => b.id === FIRST).href;

const link = async (at, value, words, saved) => {
  const field = at.page.locator(LINK);
  const now = () => field.evaluate((el) => [el.value, el.getAttribute('aria-invalid') === 'true', document.getElementById(el.getAttribute('aria-describedby'))?.textContent ?? '']);
  await until(async () => (await now())[2] === words, `the mark says ${JSON.stringify(words)}`);
  const [text, marked] = await now();
  expect(text === value, `the field has ${text.length} signs, not ${value.length}`);
  expect(marked === (words !== ''), `the field is ${marked ? '' : 'not '}marked`);
  await wait(900);
  await until(() => href(at) === saved, `the draft has ${saved.length} signs, it has ${href(at).length}`);
};

const enterLink = async (at, text) => {
  await at.page.locator(LINK).fill('');
  await at.page.locator(LINK).focus();
  await at.page.keyboard.insertText(text);
};

const typeLink = async ({ page }, text) => {
  await page.locator(LINK).focus();
  await page.keyboard.press('End');
  await page.keyboard.type(text);
};

const pasteLink = ({ page }, text) =>
  page.locator(LINK).evaluate((el, words) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', words);
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
    if (el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))) document.execCommand('insertText', false, words);
  }, text);

const publicLinks = async ({ page }) => {
  await page.locator('.about-md').filter({ hasText: 'odd' }).first().waitFor();
  return page.locator('a[href*="shop.example"], a[href^="https://https/"]').evaluateAll((all) => [...new Set(all.map((one) => one.getAttribute('href')))]);
};

const sameJson = (now, want, what) => expect(JSON.stringify(now) === JSON.stringify(want), `${what}: ${JSON.stringify(now)}`);

const OLD_LINK = 'https://https//shop.example/';
const OLD_ALONE = 'https://https/';
const OLD_SITE = 'https://shop.example)/';
const keepsOld = async (at, old, words) => {
  await edit(at, SECOND);
  await at.page.keyboard.type(' words');
  await until(() => md(at, SECOND) === 'second words', 'the other block is saved');
  sameJson(href(at), old, 'the saved link');
  await publish(at);
  sameJson(await publicLinks(at), [old], 'the links of the published page');
  await at.page.locator('#about-edit').click();
  await edit(at, FIRST);
  await link(at, old, words, old);
  await at.page.locator(LINK).focus();
  await at.page.keyboard.press('End');
  await at.page.keyboard.type('a');
  await link(at, `${old}a`, words, '');
  await enterLink(at, 'https://shop.example/');
  await link(at, 'https://shop.example/', '', 'https://shop.example/');
};
const linkNow = ({ page }) => page.locator(LINK).evaluate((el) => [el.value, el.selectionStart, el.selectionEnd, document.activeElement === el]);
const linkIs = async (at, want, when) => {
  await wait(150);
  sameJson(await linkNow(at), want, `the field ${when}`);
};
const linkReads = async (at, text, when) => {
  await until(async () => (await linkNow(at))[0] === text, `the field reads ${text} ${when}`);
  await wait(200);
  expect((await linkNow(at))[0] === text, `the field ends with ${(await linkNow(at))[0]} ${when}`);
};
const closed = async (at, shut) => {
  await shut(at);
  await at.page.locator('#about-block-modal').waitFor({ state: 'detached' });
  await edit(at, FIRST);
};
const LEAVES = {
  tab: ({ page }) => page.keyboard.press('Tab'),
  'shift and tab': ({ page }) => page.keyboard.press('Shift+Tab'),
  'a press elsewhere': (at) => at.page.locator('#about-set-w-value, #about-set-w').first().click(),
  'the done key': (at) => at.phone ? at.page.keyboard.press('Enter') : at.page.keyboard.press('Tab'),
  'the cross': (at) => closed(at, ({ page }) => page.locator('#about-modal-close').click()),
  escape: (at) => closed(at, ({ page }) => page.keyboard.press('Escape')),
  'a press beside the window': (at) => closed(at, ({ page }) => page.mouse.click(4, 60))
};
const reloaded = async (at) => {
  await at.page.reload({ waitUntil: 'domcontentloaded' });
  await at.page.locator('#about-edit').click();
  await edit(at, FIRST);
};
const readsThrough = async (at, text, shown, words, saved) => {
  const { page } = at;
  const stop = async (want, when) => {
    await linkReads(at, want, `${when}, of ${text}`);
    const mark = await page.locator(LINK).evaluate((el) => [el.getAttribute('aria-invalid') === 'true', document.getElementById(el.getAttribute('aria-describedby'))?.textContent ?? '']);
    sameJson(mark, [words !== '', words], `the mark ${when}, of ${text}`);
    await until(() => href(at) === saved, `${saved || 'nothing'} is saved ${when}, of ${text}`);
  };
  await enterLink(at, '');
  await until(() => href(at) === '', 'the field is empty');
  await typeLink(at, text);
  await stop(text, 'typed');
  const from = at.api.hrefs.length;
  await page.keyboard.press('Tab');
  await stop(shown, 'after tab');
  await typeLink(at, 'a');
  await page.keyboard.press('Backspace');
  await stop(shown, 'after a letter and back');
  await page.keyboard.press('Tab');
  await stop(shown, 'after the second tab');
  await LEAVES['the cross'](at);
  await stop(shown, 'opened again');
  if (!saved) sameJson(at.api.hrefs.slice(from).filter(Boolean), [], `the links saved on the way, of ${text}`);
};
const readsAll = (rows, words) => ['odd', async (at) => {
  await edit(at, FIRST);
  for (const [text, saved = '', shown = saved || text] of rows) await readsThrough(at, text, shown, words, saved);
  const [text, saved = '', shown = saved] = rows.at(-1);
  await wait(900);
  await until(() => href(at) === saved, `${saved || 'nothing'} is saved at last`);
  await reloaded(at);
  await linkReads(at, shown, `on a new page, of ${text}`);
  expect((await at.page.locator(LINK).getAttribute('aria-invalid')) === null, 'the link is marked on a new page');
}];
const webName = (name) => `https://${name}.example/`;
const CODED_SIGNS = [['a\u2215b', 'xn--ab-6bv'], ['a\u2044b', 'xn--ab-c6t'], ['a\u29f8b', 'xn--ab-88z'], ['a\u2571b', 'xn--ab-wfx'], ['a\ua789b', 'xn--ab-jz8h'], ['a\u01c3b', 'xn--ab-z1a'], ['a\u0338b', 'xn--ab-yyb'], ['a\u00b7b', 'xn--ab-0ea'], ['a\u30fbb', 'xn--ab-3n4a']];
const IN_SIGNS = [['\u{1f43a}.example', 'xn--fp8h.example'], ['sh\u201dop.example', 'xn--shop-hb7a.example'], ['col\u00b7lecci\u00f3.cat', 'xn--collecci-ioa91d.cat'], ['\u30a2\u30fb\u30a4.example', 'xn--ccke4x.example'], ['a\u30ab\u30f3b.example', 'xn--ab-8g4a9l.example']];
const DOTS_CODED = [
  ['col\u00b7lecci\u00f3.example', 'xn--collecci-ioa91d.example'], ['l\u00b7l.example', 'xn--ll-0ea.example'], ['\u30a2\u30fbb.example', 'xn--b-eeu1m.example'],
  ['a\u30fb\u30a4.example', 'xn--a-jeuum.example'], ['\u30fb\u30a2.example', 'xn--cckyj.example'], ['\u30a2\u30fb.example', 'xn--cckzj.example']
];
const LIKE_SLASH = [['\u30bd', 'si4a'], ['\u30be', 'vi4a'], ['\u30f3', 'fn4a'], ['\u4e40', 'd02c'], ['\u4e41', 'g02c']].map(([sign, code]) => [`a${sign}b.example`, `xn--ab-${code}.example`]);
const LIKE_ANOTHER = [
  ['1\u0437.example', 'xn--1-ntb.example'], ['\u00feing.example', 'xn--ing-ooa.example'], ['l\u0259ng.example', 'xn--lng-dtb.example'], ['a\u0e01b.example', 'xn--ab-mqi.example'], ['a\u30fc.example', 'xn--a-kju.example'], ['\u30ab\u3078\u30ab.example', 'xn--49j7eb.example'],
  ['\u4e00b.example', 'xn--b-zn6a.example'], ['a\u30ab\u4e36b.example', 'xn--ab-8g4a482k.example'], ['b6\u4e3f\u30fc\u30c8.example', 'xn--b6-rj4axi600l.example'], ['\u0915\u0301.example', 'xn--lsa522a.example'], ['\u0130stanbul.example', 'xn--istanbul-o0e.example'], ['\u30a2\u3099b.example', 'xn--b-vdu0a.example']
];
const LIKE_NONE = [['\u00feing.is', 'xn--ing-ooa.is'], ['l\u0259ng.az', 'xn--lng-dtb.az'], ['\u0441\u0430\u0445\u043e.example', 'xn--80a2ahr.example'], ['a\u{1f4a7}.example', 'xn--a-tb3s.example'], ['\u00e9\u65e5\u672c.example', 'xn--9ca8182cb2a.example'], ['a\ud55c.example', 'xn--a-472g.example'], ['b6\u30ce\u30fc\u30c8.example', 'xn--b6-rj4axa4u.example']];
const OLD_LINKS = ['panel', 'image', 'gallery', 'buttons'].map((kind, i) => {
  const href = webName(CODED_SIGNS[i][1]);
  const items = [{ label: '', href, file: 0 }, ...(kind === 'buttons' ? [{ label: 'moss', href: '', file: 0 }] : [])];
  return { ...block(`ooooooooo${i}`, 1 + 8 * (i % 2), 'words'), row: 5 + 6 * Math.floor(i / 2), h: 6, kind, ...(i < 2 ? { href, file: i } : { items }) };
});
const awayAndBack = async ({ context, page }, look) => {
  const other = await context.newPage();
  await other.goto('about:blank');
  await other.bringToFront();
  await wait(200);
  await look('with another page in front');
  await page.bringToFront();
  await other.close();
  await look('with the page back in front');
  const tell = (away) => page.locator(LINK).evaluate((el, gone) => {
    const names = gone ? ['blur', 'focusout'] : ['focus', 'focusin'];
    for (const name of names) el.dispatchEvent(new FocusEvent(name, { bubbles: name.startsWith('focus') && name !== 'focus' }));
    if (gone) window.dispatchEvent(new Event('blur'));
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (gone ? 'hidden' : 'visible') });
    document.dispatchEvent(new Event('visibilitychange'));
  }, away);
  await tell(true);
  await wait(200);
  await look('while the window is away');
  await tell(false);
  await look('after the window is back');
};
const CODED = 'https://xn--mnchen-3ya.example/';
const LETTERED = 'https://m\u00fcnchen.example/';
const PREVIEWED = [
  ['shop.example', 'https://shop.example/'], ['https://shop.example)', 'https://shop.example/'], ['"https://shop.example"', 'https://shop.example/'], ['(https://shop.example/moss_(plant))', 'https://shop.example/moss_(plant)'],
  ['\u200bhttps://shop.example/', 'https://shop.example/'], ['SHOP.example/A b', 'https://shop.example/A%20b'], ['https://shop.example/a|b', `https://shop.example/a${ENGINE === 'chromium' ? '%7C' : '|'}b`], ['https://shop.example\\a', 'https://shop.example/a'],
  ['m\u00fcnchen.example', CODED, LETTERED], ['mu\u0308nchen.example', CODED, LETTERED], ['M\u00dcNCHEN.example', CODED, LETTERED], [CODED, CODED, LETTERED], ['sh\u043ep.example', 'https://xn--shp-ted.example/'], ['a\u2215b.example', 'https://xn--ab-6bv.example/'],
  ['https://shop.example/?a=[1]', 'https://shop.example/?a=[1]'], ['shop.example.', 'https://shop.example./'], ['https://shop.example:443/', 'https://shop.example/'], ['https://shop.example:80/', 'https://shop.example:80/'],
  ['shop.example/a#b', 'https://shop.example/a#b'], ['https://shop.example/%41%c3%bc', 'https://shop.example/%41%c3%bc'], ['https://[::1])', 'https://[::1]/'],
  ['https//shop.example', ''], ['https://https://shop.example', ''], ['https://sh(op.example/a', ''], ['ftp://shop.example/a', ''], ['https://xn--a.example/', '']
];
const rowId = (i) => `rrrrrrrr${100 + i}`;
const previewLinks = async ({ page, phone }) => {
  if (await page.locator('#about-modal-close').count()) await page.locator('#about-modal-close').click();
  await page.locator('#about-block-modal').waitFor({ state: 'detached' });
  await page.waitForFunction(() => !history.state?.mobileSheet);
  if (phone) await page.locator('#about-more').click();
  await page.locator('#about-preview').click();
  await page.locator('#about-preview-close').waitFor();
  await wait(300);
  const links = await page.locator('#about-preview-close').evaluate(() => [...document.querySelectorAll('a[data-text-link]')].map((one) => [one.id.replace('about-text-link-', ''), one.getAttribute('href')]));
  await page.locator('#about-preview-close').click();
  await page.locator('#about-preview-close').waitFor({ state: 'detached' });
  return links;
};
const REASONS = [['ftp://shop.example/a', NO_START], ['https://xn--a.example/', BAD_SITE], [address(501), TOO_LONG], ['https://ann@shop.example/', 'take out the name before @'], ['https://my shop.example/', SPACED], ['https://shop.example:99999/', BAD_PORT], ['https://', NO_SITE], ['https//shop.example', BAD_START], ['https://https://shop.example', TWO_STARTS]];
const GOOD = 'https://shop.example/a';
const WHY = '#about-set-href-why';

const linkPlaces = ({ page }) =>
  page.evaluate(() => {
    const spots = ['#about-block-modal [role=dialog]', '#about-set-font', '#about-block-footer', 'label[for=about-set-href]', '#about-set-href', '#about-set-size-row', '#about-duplicate', '#about-modal-delete'].map((what) => {
      const { x, y, width, height } = document.querySelector(what).getBoundingClientRect();
      return [what, x, y, width, height];
    });
    const inner = document.querySelector('#about-block-settings').closest('aside').parentElement;
    return JSON.stringify([...spots, ['scroll', inner.scrollHeight, inner.scrollWidth, inner.scrollTop]]);
  });

const reasonStands = async ({ page }, words) => {
  await until(async () => (await page.locator(WHY).count()) === 1 && (await page.locator(WHY).isVisible()), `${JSON.stringify(words)} stands by the link`);
  const now = await page.evaluate(([what, field]) => {
    const el = document.querySelector(what);
    const label = el.getBoundingClientRect();
    const link = document.querySelector(field).getBoundingClientRect();
    const above = document.querySelector('#about-set-font').getBoundingClientRect();
    const sheet = el.closest('aside').getBoundingClientRect();
    return {
      text: el.textContent,
      whole: el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight,
      inside: label.left >= sheet.left && label.right <= sheet.right && label.top >= 0 && label.bottom <= innerHeight,
      free: label.bottom <= link.top && label.top >= above.bottom,
      hidden: el.getAttribute('aria-hidden')
    };
  }, [WHY, LINK]);
  expect(JSON.stringify(now) === JSON.stringify({ text: words, whole: true, inside: true, free: true, hidden: 'true' }), `the reason is ${JSON.stringify(now)}`);
};

const showLink = async ({ page }) => {
  await page.locator('#about-block-actions').evaluate((el) => el.scrollIntoView({ block: 'end' }));
  await wait(300);
};

const tellsReasons = async (at) => {
  await enterLink(at, GOOD);
  await showLink(at);
  const before = await linkPlaces(at);
  for (const [text, words] of REASONS) {
    await enterLink(at, text);
    await reasonStands(at, words);
    const now = await linkPlaces(at);
    expect(now === before, `something moved: ${before} is now ${now}`);
    await enterLink(at, GOOD);
    await until(async () => (await at.page.locator(WHY).count()) === 0, 'the reason is gone');
    const after = await linkPlaces(at);
    expect(after === before, `something moved: ${before} is now ${after}`);
  }
};

const tooltipTells = async ({ page }, words) => {
  const tip = page.locator('[role=tooltip]').filter({ hasText: words });
  await page.mouse.move(2, 2);
  await page.locator(`${LINK} ~ .contents svg`).hover();
  await until(async () => (await tip.count()) === 1, `the tooltip says ${JSON.stringify(words)}`);
  await page.mouse.move(2, 2);
  await until(async () => (await tip.count()) === 0, 'the tooltip is gone');
};

const TITLE_LIMITS = { title: 80, sub: 160 };
const FLAG = '\u{1F1EB}\u{1F1F7}';
const FAMILY = '\u{1F468}\u200d\u{1F469}\u200d\u{1F467}\u200d\u{1F466}';
const headed = (field, free) => ({ kind: 'heading', w: 16, title: 'my page', sub: 'made up', [field]: `the wolves ${words(TITLE_LIMITS[field] - free - 12)}Z` });
const ink = (field) => `#about-modal-ink-${FIRST}-${field}`;
const LINE = `#about-canvas [data-block="${FIRST}"]`;

const enterField = async ({ page }, field, at, picked = 0) => {
  await page.locator(`${LINE} > [role=button]`).focus();
  await page.keyboard.press('Enter');
  await page.locator(ink(field)).waitFor();
  await page.evaluate(([what, from, to]) => {
    const el = document.querySelector(what);
    el.focus();
    getSelection().setBaseAndExtent(el.firstChild, from, el.firstChild, to);
  }, [ink(field), at, at + picked]);
};

const pasteInto = ({ page }, field, text) =>
  page.evaluate(([what, words]) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', words);
    document.querySelector(what).dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
  }, [ink(field), text]);

const fieldIs = async ({ page }, field, text, caret) => {
  const look = () =>
    page.evaluate(([what, care]) => {
      const el = document.querySelector(what);
      const s = getSelection();
      if (!care) return JSON.stringify([el.textContent, null]);
      const before = document.createRange();
      before.selectNodeContents(el);
      before.setEnd(s.focusNode, s.focusOffset);
      return JSON.stringify([el.textContent, before.toString().length]);
    }, [ink(field), caret !== null]);
  const want = JSON.stringify([text, caret]);
  await until(async () => (await look()) === want, `the ${field} is ${want}`).catch(async (e) => {
    throw new Error(`${e.message}, it is ${await look()}`);
  });
};

const titleSaves = async (at, field, text) => {
  await until(() => at.api.draft.blocks.find((b) => b.id === FIRST)[field] === text, `saved ${text}`);
  await at.page.locator('#about-modal-close').click();
  await at.page.locator('#about-block-modal').waitFor({ state: 'detached' });
  const drawn = await at.page.locator(`${LINE} ${field === 'title' ? 'h2' : 'h2 + p'}`).textContent();
  expect(drawn === text, `the page shows ${drawn}`);
  expect(at.api.draft.blocks.find((b) => b.id === FIRST)[field] === text, 'the saved words changed');
};

const titles = (field) => {
  const start = (free) => headed(field, free);
  const was = (free) => start(free)[field];
  const put = (free, at, text, picked = 0) => was(free).slice(0, at) + text + was(free).slice(at + picked);
  return {
    [`a full ${field} refuses a letter anywhere`]: [start(0), async (at) => {
      const full = was(0);
      for (const place of [10, 0, full.length]) {
        await enterField(at, field, place);
        await at.page.keyboard.type('!?');
        await fieldIs(at, field, full, place);
        await at.page.locator('#about-modal-close').click();
        await at.page.locator('#about-block-modal').waitFor({ state: 'detached' });
      }
      await enterField(at, field, 10);
      await at.page.keyboard.type('!');
      await at.page.keyboard.press('Backspace');
      await at.page.keyboard.type('?!');
      await fieldIs(at, field, `${full.slice(0, 9)}?${full.slice(10)}`, 10);
      await titleSaves(at, field, `${full.slice(0, 9)}?${full.slice(10)}`);
    }],
    [`undo in a ${field} takes back what went in before a refused letter`]: [start(1), async (at) => {
      await enterField(at, field, 10);
      await at.page.keyboard.type('!?.');
      await fieldIs(at, field, put(1, 10, '!'), 11);
      await at.page.keyboard.press(`${mod}+z`);
      await fieldIs(at, field, was(1), 10);
      await at.page.keyboard.press(`${mod}+Shift+z`);
      await fieldIs(at, field, put(1, 10, '!'), 11);
      await titleSaves(at, field, put(1, 10, '!'));
    }],
    [`a letter over picked words goes into a full ${field}`]: [start(0), async (at) => {
      await enterField(at, field, 4, 6);
      await at.page.keyboard.type('!');
      await fieldIs(at, field, put(0, 4, '!', 6), 5);
      await titleSaves(at, field, put(0, 4, '!', 6));
    }],
    [`a paste into a ${field} is cut, not its end`]: [start(3), async (at) => {
      await enterField(at, field, 10);
      await pasteInto(at, field, 'pasted\nwords');
      await fieldIs(at, field, put(3, 10, 'pas'), 13);
      await at.page.keyboard.press(`${mod}+z`);
      await fieldIs(at, field, was(3), 10);
      await at.page.keyboard.press(`${mod}+Shift+z`);
      await titleSaves(at, field, put(3, 10, 'pas'));
    }],
    [`a sign that does not fit whole is left out of a ${field}`]: [start(4), async (at) => {
      await enterField(at, field, 10);
      await pasteInto(at, field, `abc${FLAG}`);
      await fieldIs(at, field, put(4, 10, 'abc'), 13);
      await at.page.keyboard.insertText(FLAG);
      await at.page.keyboard.insertText(FAMILY);
      await fieldIs(at, field, put(4, 10, 'abc'), 13);
      await titleSaves(at, field, put(4, 10, 'abc'));
    }],
    [`a longer word from the browser leaves a full ${field} alone`]: [start(0), async (at) => {
      await enterField(at, field, 10);
      const stopped = await at.page.evaluate((what) => {
        const el = document.querySelector(what);
        const word = new StaticRange({ startContainer: el.firstChild, startOffset: 4, endContainer: el.firstChild, endOffset: 10 });
        return !el.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertReplacementText', data: 'wolverines', bubbles: true, cancelable: true, targetRanges: [word] }));
      }, ink(field));
      expect(stopped, 'the longer word was let in');
      await fieldIs(at, field, was(0), 10);
    }],
    [`cdp: a composed word that fits goes into a ${field}`]: [start(2), async (at) => {
      await enterField(at, field, 10);
      await compose(at, ['n', 'ni', 'nih', 'niha', 'nihao'], '你好');
      await fieldIs(at, field, put(2, 10, '你好'), 12);
      await at.page.keyboard.press(`${mod}+z`);
      await fieldIs(at, field, was(2), null);
      await at.page.keyboard.press(`${mod}+Shift+z`);
      await fieldIs(at, field, put(2, 10, '你好'), 12);
      await titleSaves(at, field, put(2, 10, '你好'));
    }],
    [`cdp: a composed word that is too long is cut in a ${field}`]: [start(3), async (at) => {
      await enterField(at, field, 10);
      await compose(at, ['n', 'ni', 'nih', 'nihao'], '你好你好呀');
      await fieldIs(at, field, put(3, 10, '你好你'), 13);
      await at.page.keyboard.press(`${mod}+z`);
      await fieldIs(at, field, was(3), 10);
      await at.page.keyboard.press(`${mod}+Shift+z`);
      await titleSaves(at, field, put(3, 10, '你好你'));
    }],
    [`cdp: a composed word leaves a full ${field} alone`]: [start(0), async (at) => {
      await enterField(at, field, 10);
      await compose(at, ['n', 'ni'], '你');
      await fieldIs(at, field, was(0), 10);
      await at.page.keyboard.press('Backspace');
      await titleSaves(at, field, was(0).slice(0, 9) + was(0).slice(10));
    }],
    [`cdp: a word taken up again by the keyboard is cut in its place in a ${field}`]: [start(1), async (at) => {
      await enterField(at, field, 10);
      const cdp = await at.context.newCDPSession(at.page);
      await cdp.send('Input.imeSetComposition', { text: 'wolver', selectionStart: 6, selectionEnd: 6, replacementStart: 4, replacementEnd: 10 });
      await cdp.send('Input.imeSetComposition', { text: 'wolverines', selectionStart: 10, selectionEnd: 10 });
      await cdp.send('Input.insertText', { text: 'wolverines' });
      await fieldIs(at, field, put(1, 4, 'wolveri', 6), 11);
      await titleSaves(at, field, put(1, 4, 'wolveri', 6));
    }],
    [`events: a word taken up again is cut in its place in a ${field}`]: [start(1), async (at) => {
      await enterField(at, field, 10);
      await composeEvents(at, ink(field), 'firefox', ['wolfho'], 'wolfhound', 'wolves');
      await fieldIs(at, field, put(1, 4, 'wolfhou', 6), 11);
      await titleSaves(at, field, put(1, 4, 'wolfhou', 6));
    }],
    ...Object.fromEntries(
      ['safari', 'firefox', ...(ENGINE === 'webkit' ? ['end first'] : [])].map((order) => [
        `events as in ${order}: a composed word in a ${field} loses its Latin letters, not the end`,
        [start(3), async (at) => {
          await enterField(at, field, 10);
          await composeEvents(at, ink(field), order, ['n', 'ni', 'nih', 'nihao'], '你好');
          await fieldIs(at, field, put(3, 10, '你好'), 12);
          await composeEvents(at, ink(field), order, ['n', 'ni', 'nih'], '你好');
          await fieldIs(at, field, put(3, 10, '你好你'), 13);
          await titleSaves(at, field, put(3, 10, '你好你'));
        }]
      ])
    )
  };
};

const lineOf = (field) => `${ink(field)}-full`;

const around = ({ page }, field) =>
  page.evaluate((line) => JSON.stringify([innerWidth, document.documentElement.scrollWidth, ...[...document.querySelectorAll('#about-block-modal :is(section,header,h2,button,input,aside,p,[role=textbox],.tabular-nums,#about-modal-block,#about-modal-face)')].filter((e) => !e.closest(line)).map((e) => {
    const { x, y, width, height } = e.getBoundingClientRect();
    return [e.id, x, y, width, height];
  })]), lineOf(field));

const fieldSays = async (at, field, text, times) => {
  await until(async () => (await heard(at, lineOf(field))) === text, `the ${field} says ${JSON.stringify(text)}`);
  await wait(150);
  const seen = await at.page.evaluate(([what, line, box]) => {
    const [el, note, model] = [what, line, box].map((one) => document.querySelector(one));
    const count = note.nextElementSibling;
    const [r, next, field, face] = [note, count ?? note, el.parentElement, document.querySelector('#about-modal-face')].map((one) => one.getBoundingClientRect());
    const shown = [...note.children].find((one) => getComputedStyle(one).opacity === '1');
    const range = document.createRange();
    if (shown) range.selectNodeContents(shown);
    const text = range.getBoundingClientRect();
    const scale = field.width / el.parentElement.offsetWidth;
    const [look, other, model_] = [note, count ?? note, model].map((one) => getComputedStyle(one));
    const letters = ['fontSize', 'fontFamily', 'fontWeight', 'fontVariantNumeric'];
    return {
      heard: note.getAttribute('role') === 'status' && !note.closest('[aria-hidden]'),
      place: !note.textContent || (/^\d+\/\d+$/.test(count.textContent) && next.left - text.right > 2 * scale && next.left - text.right < 9 * scale && Math.abs(r.bottom - next.bottom) < 0.6 && Math.abs(r.height - next.height) < 0.6),
      inside: !note.textContent || (text.left >= field.left - 0.6 && r.bottom <= face.bottom + 0.5 && note.scrollWidth <= note.clientWidth + 1),
      same: look.color === model_.color && letters.every((one) => look[one] === other[one]),
      header: model.textContent,
      typing: document.activeElement === el,
      said: window.said
    };
  }, [ink(field), lineOf(field), notice]);
  expect(seen.heard, 'a screen reader does not hear the line');
  expect(seen.place && seen.inside, `the line of the ${field} is not just left of the count: ${JSON.stringify(seen)}`);
  expect(!text || seen.same, 'the line does not look like the count, in the red of the text box');
  expect(seen.header === '', 'the header says it too');
  expect(seen.typing, `the ${field} lost the focus`);
  expect(seen.said.length === times, `it was said ${seen.said.length} times, not ${times}`);
};

const full = (field) => {
  const start = (free) => headed(field, free);
  const other = field === 'title' ? 'sub' : 'title';
  const begin = async (at, place = 10, picked = 0) => {
    await enterField(at, field, place, picked);
    await wait(500);
    await listen(at, lineOf(field));
  };
  return {
    [`notice: a full ${field} says so once, until there is room`]: [start(1), async (at) => {
      await begin(at);
      await fieldSays(at, field, '', 0);
      await at.page.keyboard.type('!');
      await fieldSays(at, field, '', 0);
      const before = await around(at, field);
      expect(JSON.parse(before).length > 12, 'nothing was measured');
      await at.page.keyboard.type('?');
      await fieldSays(at, field, FULL, 1);
      expect((await around(at, field)) === before, 'something moved when the line came');
      await at.page.keyboard.type('abcde');
      await fieldSays(at, field, FULL, 1);
      await at.page.keyboard.press('Backspace');
      await fieldSays(at, field, '', 1);
      await at.page.keyboard.type('xyz');
      await fieldSays(at, field, FULL, 2);
      expect((await around(at, field)) === before, 'something moved when the line came again');
    }],
    [`notice: a cut paste into a ${field} is told each time, and undo ends it`]: [start(3), async (at) => {
      await begin(at);
      await pasteInto(at, field, 'pasted\nwords');
      await fieldSays(at, field, CUT, 1);
      await pasteInto(at, field, 'more');
      await fieldSays(at, field, CUT, 2);
      await at.page.keyboard.type('!');
      await fieldSays(at, field, CUT, 2);
      await at.page.keyboard.press(`${mod}+z`);
      await fieldSays(at, field, '', 2);
      await at.page.keyboard.press(`${mod}+Shift+z`);
      await fieldSays(at, field, CUT, 3);
    }],
    [`notice: words put into a ${field} at once are told when they are cut`]: [start(2), async (at) => {
      const text = start(2)[field];
      const cut = `${text.slice(0, 10)}ab${text.slice(10)}`;
      await begin(at);
      await at.page.keyboard.insertText('abcd');
      await fieldIs(at, field, cut, 12);
      await fieldSays(at, field, CUT, 1);
      await at.page.keyboard.press(`${mod}+z`);
      await fieldIs(at, field, text, 10);
      await fieldSays(at, field, '', 1);
      await at.page.keyboard.press(`${mod}+Shift+z`);
      await fieldIs(at, field, cut, 12);
      await fieldSays(at, field, CUT, 2);
      await at.page.keyboard.press('Backspace');
      await fieldSays(at, field, '', 2);
      await at.page.keyboard.insertText('z');
      await fieldSays(at, field, '', 2);
      await at.page.keyboard.insertText('yz');
      await fieldSays(at, field, FULL, 3);
    }],
    [`notice: a paste that just fits a ${field} says nothing`]: [start(3), async (at) => {
      await begin(at);
      await pasteInto(at, field, 'abc');
      await fieldIs(at, field, `${start(3)[field].slice(0, 10)}abc${start(3)[field].slice(10)}`, 13);
      await fieldSays(at, field, '', 0);
    }],
    [`notice: a letter over a picked one ends the line of a full ${field}, and so does leaving it`]: [start(0), async (at) => {
      await begin(at, 4, 1);
      await at.page.keyboard.press('ArrowRight');
      await at.page.keyboard.insertText(FLAG);
      await fieldSays(at, field, FULL, 1);
      await at.page.keyboard.press('Shift+ArrowLeft');
      await at.page.keyboard.type('W');
      await fieldSays(at, field, '', 1);
      await at.page.keyboard.type('!');
      await fieldSays(at, field, FULL, 2);
      await at.page.locator(ink(other)).click();
      await until(async () => (await heard(at, lineOf(field))) === '', 'the line goes with the field');
    }],
    [`notice: on a narrow phone the line of a full ${field} is short and stays inside`]: [{ ...start(3), w: 8 }, async (at) => {
      await at.page.setViewportSize({ width: 320, height: 640 });
      await begin(at);
      await pasteInto(at, field, 'pasted words');
      await until(async () => (await heard(at, lineOf(field))) === CUT, 'the whole sentence is heard');
      const seen = await at.page.locator(lineOf(field)).evaluate((e) => ({
        text: [...e.children].filter((c) => getComputedStyle(c).opacity === '1').map((c) => c.textContent).join(),
        lines: Math.round(e.offsetHeight / parseFloat(getComputedStyle(e).lineHeight)),
        inside: e.scrollWidth <= e.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth
      }));
      expect([CUT, FULL].includes(seen.text) && seen.lines === 1 && seen.inside, `the line is ${JSON.stringify(seen)}`);
    }],
    [`cdp: notice: a composed word that has no room in a ${field} is told once`]: [start(1), async (at) => {
      await begin(at);
      await compose(at, ['n', 'ni', 'nih'], '你好');
      await fieldSays(at, field, CUT, 1);
      await compose(at, ['n', 'ni'], '你');
      await fieldSays(at, field, CUT, 1);
      await at.page.keyboard.press('Backspace');
      await fieldSays(at, field, '', 1);
      await compose(at, ['n', 'ni'], '你');
      await fieldSays(at, field, '', 1);
      await compose(at, ['n', 'ni'], '你');
      await fieldSays(at, field, FULL, 2);
    }],
    [`notice: a word composed as in safari in a full ${field} is told`]: [start(0), async (at) => {
      await begin(at);
      for (let i = 0; i < 3; i += 1) {
        await composeEvents(at, ink(field), 'safari', ['n', 'ni'], '你');
        await fieldSays(at, field, FULL, 1);
      }
    }],
    [`notice: a line break in a short ${field} says nothing`]: [{ ...start(0), [field]: 'the wolves' }, async (at) => {
      await begin(at, 3);
      await at.page.locator(ink(field)).evaluate((el) => el.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertLineBreak', bubbles: true, cancelable: true })));
      await fieldIs(at, field, 'the  wolves', 4);
      await fieldSays(at, field, '', 0);
    }]
  };
};

const GROUNDS = {
  red: { paint: '#b91c1c' },
  banner: { fill: 'accent' },
  picture: { fill: 'image', bg: 7 }
};

const plateOf = ({ page }, field) =>
  page.evaluate((what) => {
    const line = document.querySelector(what);
    const count = line.nextElementSibling;
    const plate = line.closest('[data-plate]');
    const parts = (color) => color.match(/[\d.]+/g).map(Number);
    const light = (color) => {
      const [r, g, b] = color.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (one, two) => {
      const [more, less] = [light(one), light(two)].sort((a, b) => b - a);
      return (more + 0.05) / (less + 0.05);
    };
    const theme = (name) => parts(getComputedStyle(document.documentElement).getPropertyValue(name));
    const card = theme('--background-secondary');
    const back = plate && parts(getComputedStyle(plate).backgroundColor);
    const over = (ground) => back.slice(0, 3).map((v, i) => v * (back[3] ?? 1) + ground[i] * (1 - (back[3] ?? 1)));
    const reads = (el, plain) => !back || [[0, 0, 0], [185, 28, 28], [255, 255, 255]].every((ground) => contrast(parts(getComputedStyle(el).color), over(ground)) >= contrast(theme(plain), card) - 0.05);
    const box = plate?.getBoundingClientRect();
    const holds = (el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const r = range.getBoundingClientRect();
      const row = count.getBoundingClientRect();
      return !box || (box.left < r.left && box.right > r.right && box.top < row.top && box.bottom > row.bottom);
    };
    const shown = [...line.children].find((one) => getComputedStyle(one).opacity === '1');
    return {
      count: count?.textContent ?? '',
      line: shown?.textContent ?? '',
      plate: Boolean(plate),
      reads: !count || (reads(count, '--text-tertiary') && reads(line, '--decrease')),
      holds: !count || (holds(count) && (!shown || holds(shown)))
    };
  }, lineOf(field));

const platesFor = (field) => {
  const max = TITLE_LIMITS[field];
  const near = max * 0.8;
  const free = max - near + 1;
  const walk = async (at, plate) => {
    const is = async (count, line, stands) => {
      const want = JSON.stringify({ count, line, plate: stands, reads: true, holds: true });
      let seen = '';
      await until(async () => (seen = JSON.stringify(await plateOf(at, field))) === want, `the plate of the ${field} is ${want}`).catch((e) => {
        throw new Error(`${e.message}, it is ${seen}`);
      });
    };
    for (const theme of ['dark', 'light']) {
      at.api.draft = { ...at.api.draft, blocks: at.api.draft.blocks.map((b) => (b.id === FIRST ? { ...b, [field]: headed(field, free)[field] } : b)) };
      await at.page.evaluate((name) => localStorage.setItem('settings.theme', JSON.stringify({ kind: 'preset', name })), theme);
      await enter(at);
      await enterField(at, field, 10);
      await is('', '', false);
      await at.page.keyboard.type('!');
      await is(`${near}/${max}`, '', plate);
      await pasteInto(at, field, words(max - near));
      await is(`${max}/${max}`, '', plate);
      await at.page.keyboard.type('?');
      await is(`${max}/${max}`, FULL, plate);
      await at.page.keyboard.press('Backspace');
      await is(`${max - 1}/${max}`, '', plate);
      await until(() => [...at.api.draft.blocks.find((b) => b.id === FIRST)[field]].length === max - 1, 'the words were saved');
    }
  };
  return {
    ...Object.fromEntries(Object.entries(GROUNDS).map(([ground, look]) => [`plate: the count of a ${field} on a ${ground} heading is read on a plate, with its line`, [{ ...headed(field, free), ...look }, (at) => walk(at, true)]])),
    [`plate: the count of a ${field} on a plain heading has none`]: [headed(field, free), (at) => walk(at, false)]
  };
};

const plates = {
  ...platesFor('title'),
  ...platesFor('sub'),
  'plate: a full text box has none, also on red': [{ md: words(MAX), paint: '#b91c1c' }, async (at) => {
    await edit(at, FIRST, 10);
    await listen(at);
    await at.page.keyboard.type('!');
    await says(at, FULL);
    expect((await at.page.locator('[data-plate]').count()) === 0, 'there is a plate');
  }]
};

const pointAt = ({ page }, field, at) =>
  page.evaluate(([what, n]) => {
    const range = document.createRange();
    const text = document.querySelector(what).firstChild;
    range.setStart(text, n);
    range.setEnd(text, n + 1);
    const { left, top, height } = range.getBoundingClientRect();
    return { x: left + 1, y: top + height / 2 };
  }, [ink(field), at]);

const drags = (free, arrives) => [{ ...headed('sub', free), title: 'wolves and moons' }, async (at) => {
  await enterField(at, 'title', 0);
  await at.page.evaluate(() => addEventListener('drop', () => (window.dropped = true), true));
  const from = await pointAt(at, 'title', 3);
  const to = await pointAt(at, 'sub', 4);
  await at.page.mouse.dblclick(from.x, from.y);
  await wait(700);
  await at.page.mouse.down();
  await wait(400);
  await at.page.mouse.move(from.x + 9, from.y + 5, { steps: 5 });
  await at.page.mouse.move(to.x, to.y, { steps: 8 });
  await wait(100);
  await at.page.mouse.up();
  await until(() => at.page.evaluate(() => window.dropped), 'the words were dropped');
  await wait(200);
  const { sub } = headed('sub', free);
  await fieldIs(at, 'sub', `${sub.slice(0, 4)}${arrives}${sub.slice(4)}`, null);
  const title = (await at.page.locator(ink('title')).textContent()).trim();
  expect(title === (arrives === 'wolves' ? 'and moons' : 'wolves and moons'), `the title is ${JSON.stringify(title)}`);
  await until(async () => (await heard(at, lineOf('sub'))) === (arrives === 'wolves' ? '' : CUT), 'the tagline says what was left out');
  if (arrives) return;
  await at.page.keyboard.press('End');
  await at.page.keyboard.type('!');
  await until(async () => (await heard(at, lineOf('sub'))) === '', 'the line goes with the next letter elsewhere');
}];

const dropped = {
  'words dragged onto a full tagline stay in the title': drags(0, ''),
  'words dragged onto a nearly full tagline stay in the title': drags(3, 'wol'),
  'words dragged onto a tagline with room for just them go in whole': drags(6, 'wolves')
};

const SITE = 'https://fern.example/';
const FEW = 'moss lark fern\n\nthe **bold elk** end\n\n### big head\n\n';
const spotted = (free, few = FEW) => `${few}${words(MAX - few.length - free)}`;

const TWO_LINES = 'moss lark fern\n\nriver otter stone';

const boxSpot = ({ page }, word, letter, place = box(FIRST)) =>
  page.evaluate(([what, text, at]) => {
    const walk = document.createTreeWalker(document.querySelector(what), NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const i = node.data.indexOf(text);
      if (i < 0) continue;
      const range = document.createRange();
      range.setStart(node, i + at);
      range.setEnd(node, i + at + 1);
      const { left, top, height } = range.getBoundingClientRect();
      return { x: left + 1, y: top + height / 2 };
    }
    throw new Error(`no ${text}`);
  }, [place, word, letter]);

const pickInLink = ({ page }, from) =>
  page.locator(LINK).evaluate((el, start) => {
    el.focus();
    el.setSelectionRange(start, el.value.length);
    const { font, paddingLeft } = getComputedStyle(el);
    const pen = Object.assign(document.createElement('canvas').getContext('2d'), { font });
    const { left, top, height } = el.getBoundingClientRect();
    return { x: left + parseFloat(paddingLeft) + pen.measureText(el.value.slice(0, start)).width - el.scrollLeft + 10, y: top + height / 2 };
  }, from);

const pickInBox = ({ page }, first, last, place = box(FIRST)) =>
  page.evaluate(([what, from, to]) => {
    const root = document.querySelector(what);
    const spot = (text) => {
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walk.nextNode(); node; node = walk.nextNode()) if (node.data.includes(text)) return [node, node.data.indexOf(text)];
      throw new Error(`no ${text}`);
    };
    const [node, at] = spot(from);
    const [end, stop] = spot(to);
    root.focus();
    getSelection().setBaseAndExtent(node, at, end, stop + to.length);
  }, [place, first, last]);

const pickedWords = ({ page }) => page.evaluate(() => getSelection().toString().replace(/\s+/g, ' '));

const mouseDrag = async ({ page }, from, to, during = async () => {}) => {
  await page.evaluate(() => {
    window.dropped = false;
    addEventListener('drop', () => (window.dropped = true), true);
  });
  await wait(200);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await wait(400);
  await page.mouse.move(from.x + 9, from.y + 3, { steps: 5 });
  await during();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await wait(100);
  await page.mouse.up();
  await until(() => page.evaluate(() => window.dropped), 'the words were dropped');
  await wait(200);
};

const boxLetters = ({ page }) => page.locator(box(FIRST)).evaluate((el) => el.innerText);

const fromLink = (word, free, arrives) => [{ md: spotted(free), href: `${SITE}wolves` }, async (at) => {
  const whole = arrives === word;
  await edit(at, FIRST);
  await listen(at);
  await at.page.locator(LINK).fill(`${SITE}${word}`);
  const from = await pickInLink(at, SITE.length);
  await mouseDrag(at, from, await boxSpot(at, 'fern', 2));
  expect((await at.page.locator(LINK).inputValue()) === `${SITE}${whole ? '' : encodeURI(word)}`, `the link has ${await at.page.locator(LINK).inputValue()}`);
  await says(at, whole ? '' : CUT, whole ? 0 : 1);
  const now = await boxLetters(at);
  expect(now.startsWith(`moss lark fe${arrives}rn\n`), `the box has ${now.slice(0, 30)}`);
  await kept(at, FIRST, arrives !== '');
  await until(() => md(at, FIRST).startsWith(`moss lark fe${arrives}rn\n`), 'the box is saved');
  expect(md(at, FIRST).length <= MAX, `${md(at, FIRST).length} characters are saved`);
  await until(() => href(at) === new URL(`${SITE}${whole ? '' : word}`).href || href(at) === `${SITE}${whole ? '' : word}`, `the link is saved, not ${href(at)}`);
}];

const inBox = (first, last, to, moved, saves = true) => [spotted(0), async (at) => {
  await edit(at, FIRST);
  await listen(at);
  const was = await boxLetters(at);
  const spot = await boxSpot(at, first, 1);
  await pickInBox(at, first, last);
  const chosen = await pickedWords(at);
  await mouseDrag(at, spot, await boxSpot(at, to, 2));
  const now = await boxLetters(at);
  if (moved) expect(moved.test(now), `the box has ${now.slice(0, 40)}`);
  else expect(now === was, `the box has ${now.slice(0, 40)}`);
  expect((await pickedWords(at)) === chosen, `picked is ${await pickedWords(at)}`);
  await says(at, moved ? '' : FULL, moved ? 0 : 1);
  await at.page.keyboard.press(`${mod}+z`);
  const back = await boxLetters(at);
  expect(back === was, `the undo leaves ${JSON.stringify(back.slice(0, 60))}`);
  if (moved) await at.page.keyboard.press(`${mod}+Shift+z`);
  await kept(at, FIRST, saves);
  if (!saves) expect(at.api.saves === 0, `a refused move was sent ${at.api.saves} times`);
  const saved = md(at, FIRST);
  expect(saved.length <= MAX && (moved ?? /^moss lark fern\n\nthe \*\*bold elk\*\* end\n/).test(saved), `saved ${saved.slice(0, 50)}`);
}];

const intoLink = (before, word, mark, more = async () => {}) => [{ md: `moss ${word} fern`, href: before }, async (at) => {
  const field = at.page.locator(LINK);
  const both = `${before}${word}`;
  const saved = mark ? before : both;
  const rest = mark ? `moss ${word} fern` : 'moss fern';
  const boxed = async () => (await boxLetters(at)).replace(/\s+/g, ' ').trim();
  const check = async () => {
    await link(at, both, mark, saved);
    expect((await boxed()) === rest, `the box has ${(await boxed()).length} letters, not ${rest.length}`);
    expect(md(at, FIRST).replace(/\s+/g, ' ').trim() === rest, `the saved text has ${md(at, FIRST).length} letters`);
  };
  await edit(at, FIRST);
  const spot = await boxSpot(at, word, 1);
  await pickInBox(at, word, word);
  const { x, y, width, height } = await field.boundingBox();
  await mouseDrag(at, spot, { x: x + width - 12, y: y + height / 2 });
  await check();
  await more(at, both, boxed, rest);
  const last = href(at);
  await enter(at);
  await edit(at, FIRST);
  expect((await field.inputValue()) === last, `after a reload the link has ${(await field.inputValue()).length} signs`);
  expect((await boxed()) === rest, `after a reload the box has ${(await boxed()).length} letters`);
}];

const placeInLink = ({ page }, n) =>
  page.locator(LINK).evaluate((el, at) => {
    const { font, paddingLeft } = getComputedStyle(el);
    const pen = Object.assign(document.createElement('canvas').getContext('2d'), { font });
    const { left, top, height } = el.getBoundingClientRect();
    return { x: left + parseFloat(paddingLeft) + pen.measureText(el.value.slice(0, at)).width - el.scrollLeft + 0.5, y: top + height / 2 };
  }, n);

const betweenLetters = (before, word, n, { mark = '', picked, twice = false }) => [{ md: `moss ${word} fern`, href: before }, async (at) => {
  const field = at.page.locator(LINK);
  await edit(at, FIRST);
  if (picked) await field.evaluate((el, [from, to]) => {
    el.focus();
    el.setSelectionRange(from, to);
  }, picked);
  const spot = await boxSpot(at, word, 1);
  if (twice) {
    await at.page.mouse.dblclick(spot.x, spot.y);
    await wait(700);
  } else await pickInBox(at, word, word);
  expect((await pickedWords(at)).trim() === word, `picked is ${await pickedWords(at)}`);
  await mouseDrag(at, spot, n < 0 ? await field.boundingBox().then(({ x, y, width, height }) => ({ x: x + width - 12, y: y + height / 2 })) : await placeInLink(at, n));
  const place = n < 0 ? before.length : n;
  const both = before.slice(0, place) + word + before.slice(place);
  const saved = mark ? before : both;
  const rest = mark ? `moss ${word} fern` : 'moss fern';
  const boxed = async () => (await boxLetters(at)).replace(/\s+/g, ' ').trim();
  await link(at, both, mark, saved);
  expect((await boxed()) === rest, `the box has ${(await boxed()).slice(0, 40)}`);
  expect(md(at, FIRST).replace(/\s+/g, ' ').trim() === rest, `saved is ${md(at, FIRST).slice(0, 40)}`);
  await enter(at);
  await edit(at, FIRST);
  expect((await field.inputValue()) === saved, `after a reload the link is ${(await field.inputValue()).slice(0, 60)}`);
  expect((await boxed()) === rest, `after a reload the box has ${(await boxed()).slice(0, 40)}`);
}];

const linkRest = (total) => 'larkelk'.repeat(200).slice(0, total - SITE.length);

const FIELDS = { md: box(FIRST), title: ink('title'), sub: ink('sub'), href: LINK };

const justFits = (from, free, copy = false) => {
  const to = from === 'title' ? 'sub' : 'title';
  const start = { ...headed(to, free), [from]: 'moss otter fern' };
  return [start, async (at) => {
    const { page } = at;
    const tidy = (text) => text.replace(/\s+/g, ' ').trim();
    const seen = async () => JSON.stringify(await Promise.all([from, to].map(async (field) => tidy(await page.locator(ink(field)).textContent()))));
    const saved = () => {
      const now = at.api.draft.blocks.find((b) => b.id === FIRST);
      return JSON.stringify([from, to].map((field) => tidy(now[field])));
    };
    const shows = async (want, what) => {
      await until(async () => (await seen()) === want, what).catch(async (e) => {
        throw new Error(`${e.message}, it is ${await seen()}`);
      });
      await until(() => saved() === want, `${what}, and is saved`);
    };
    const was = JSON.stringify([start[from], start[to]]);
    const moved = JSON.stringify([copy ? start[from] : 'moss fern', `${start[to].slice(0, 6)}otter${start[to].slice(6)}`]);
    await enterField(at, from, 5, 5);
    const grip = await pointAt(at, from, 7);
    const place = await pointAt(at, to, 6);
    const key = copy && (await page.evaluate(() => (/Mac/i.test(navigator.platform) ? 'Alt' : 'Control')));
    if (key) await page.keyboard.down(key);
    await mouseDrag(at, grip, place);
    if (key) await page.keyboard.up(key);
    await shows(moved, copy ? 'the word is in both' : 'the word is only where it was dropped');
    expect((await heard(at, lineOf(to))) === '', 'nothing is told');
    expect((await page.evaluate(() => document.activeElement.id)) === ink(to).slice(1), 'the caret is where the word was dropped');
    for (let i = 0; i < 3 && (await seen()) !== was; i += 1) {
      await page.keyboard.press(`${mod}+z`);
      await wait(300);
      expect((await seen()).includes('otter'), `undo ${i + 1} lost the word: ${await seen()}`);
    }
    await shows(was, 'the undo brings both fields back');
    for (let i = 0; i < 3 && (await seen()) !== moved; i += 1) {
      await page.keyboard.press(`${mod}+Shift+z`);
      await wait(300);
    }
    await shows(moved, 'the redo moves the word again');
  }];
};

const undone = (from, to, word, more = '', before = SITE) => [[from, to].includes('md') ? { md: 'moss lark **bold elk** fern', href: before } : { ...headed('sub', 60), title: 'wolves and moons', href: before }, async (at) => {
  const { page } = at;
  const keys = ['title', 'sub', 'md', 'href'].filter((key) => [from, to].includes('md') === (key === 'md') || key === 'href');
  const seen = async () => {
    const all = await Promise.all(keys.map((key) => page.locator(FIELDS[key]).evaluate((el) => el.value ?? el.textContent)));
    return JSON.stringify(all.map((text) => decodeURI(text).replace(/\s+/g, ' ').trim()));
  };
  const enterBlock = () => ([from, to].includes('md') ? edit(at, FIRST) : enterField(at, 'title', 0));
  await enterBlock();
  const was = await seen();
  const start = from === 'href' ? await pickInLink(at, before.indexOf(word)) : await page.evaluate(([what, text]) => {
    const root = document.querySelector(what);
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node = walk.nextNode();
    while (node && !node.data.includes(text)) node = walk.nextNode();
    const i = node.data.indexOf(text);
    root.focus();
    getSelection().setBaseAndExtent(node, i, node, i + text.length);
    const range = document.createRange();
    range.setStart(node, i + 1);
    range.setEnd(node, i + 2);
    const { left, top, height } = range.getBoundingClientRect();
    return { x: left + 1, y: top + height / 2 };
  }, [FIELDS[from], word]);
  const { x, y, width, height } = await page.locator(LINK).boundingBox();
  await mouseDrag(at, start, to === 'href' ? { x: x + width - 12, y: y + height / 2 } : to === 'md' ? await boxSpot(at, 'lark', 2) : await pointAt(at, to, 6));
  const moved = await seen();
  const [old, now] = [was, moved].map((all) => JSON.parse(all));
  const shown = (all, key) => all[keys.indexOf(key)];
  expect(shown(now, from) === shown(old, from).replace(word, '').replace(/\s+/g, ' ').trim(), `the word leaves its place, which has ${shown(now, from)}`);
  if (to === 'href') expect(shown(now, to) === `${before}${word}`, `the link takes the word, it is ${shown(now, to)}`);
  else expect(shown(now, to).includes(word), `the word arrives, there is ${shown(now, to)}`);
  const saved = async () => {
    const { md: text, title, sub, href: link } = at.api.draft.blocks.find((b) => b.id === FIRST);
    const all = { md: text.replace(/\*\*/g, ''), title, sub, href: decodeURI(link) };
    return JSON.stringify(keys.map((key) => all[key].replace(/\s+/g, ' ').trim()));
  };
  await until(async () => (await saved()) === moved, 'the drag is saved');
  if (more.includes('text')) await page.locator(FIELDS[from]).focus();
  await page.keyboard.press(`${mod}+z`);
  let back = '';
  await until(async () => (back = await seen()) === was, 'the undo').catch(() => expect(false, `the undo shows ${back}`));
  await wait(300);
  back = await seen();
  expect(back === was, `the undo ends with ${back}`);
  await until(async () => (await saved()) === back, `the undo is saved as shown, ${back}`);
  if (more.includes('redo')) {
    await page.keyboard.press(`${mod}+Shift+z`);
    await until(async () => (await seen()) === moved, 'the redo moves the word again');
    await until(async () => (await saved()) === moved, 'the redo is saved');
    await page.keyboard.press(`${mod}+z`);
    await until(async () => (await seen()) === back, 'the second undo puts the word back');
    await until(async () => (await saved()) === back, 'the second undo is saved');
  }
  await enter(at);
  await enterBlock();
  expect((await seen()) === back, `a reload shows ${await seen()}, not ${back}`);
}];

const MAC_WEBKIT_JOINS_ALL_EDITS = ENGINE === 'webkit' && process.platform === 'darwin';
const LINUX_WEBKIT_KEEPS_OLD_REDOS = ENGINE === 'webkit' && process.platform === 'linux';
const PRESSES_FOR_ANY_TWO_STEPS = 3;

const movedAbout = (start, run) => [start, async (at) => {
  const { page, api } = at;
  const keys = start.md ? ['md', 'href'] : ['title', 'sub', 'href'];
  const tidy = (all) => JSON.stringify(all.map((text) => decodeURI(text).replace(/\s+/g, ' ').trim()));
  const seen = async () => tidy(await Promise.all(keys.map((key) => page.locator(FIELDS[key]).evaluate((el) => el.value ?? el.textContent))));
  const saved = () => tidy(keys.map((key) => api.draft.blocks.find((b) => b.id === FIRST)[key]));
  const known = [];
  const rests = async (wants, what) => {
    let now = '';
    await until(async () => wants.includes(now = await seen()), what).catch(() => expect(false, `${what}: it shows ${now}`));
    await wait(300);
    now = await seen();
    expect(wants.includes(now), `${what}: it ends with ${now}`);
    await until(() => saved() === now, `${what}: saved as shown, ${now}`);
    return now;
  };
  const note = async () => {
    known.push(await seen());
    await rests(known.slice(-1), `step ${known.length}`);
    return known.at(-1);
  };
  const press = async (key, want) => rests(MAC_WEBKIT_JOINS_ALL_EDITS ? known : [want], `${key} after ${known.length} steps`);
  await (start.md ? edit(at, FIRST) : enterField(at, 'title', 0));
  const drag = async (word) => {
    const to = start.md ? await boxSpot(at, 'lark', 0) : await pointAt(at, 'title', 4);
    const link = await page.locator(LINK).inputValue();
    await mouseDrag(at, await pickInLink(at, link.indexOf(word)), to);
    const now = JSON.parse(await seen());
    expect(now[0].includes(word) && !now.at(-1).includes(word), `${word} moves, there is ${now}`);
    return note();
  };
  const typeInLink = async (text) => {
    await page.locator(LINK).focus();
    await page.keyboard.press('End');
    await page.keyboard.type(text);
    return note();
  };
  const typeIn = async (field, text) => {
    await page.evaluate((what) => {
      const el = document.querySelector(what);
      el.focus();
      getSelection().collapse(el.firstChild, 4);
    }, ink(field));
    await page.keyboard.type(text);
    return note();
  };
  const undo = async (want) => {
    await page.keyboard.press(`${mod}+z`);
    return press('undo', want);
  };
  const redo = async (want) => {
    await page.keyboard.press(`${mod}+Shift+z`);
    return press('redo', want);
  };
  const hold = async (keysDown, times) => {
    for (const key of keysDown) await page.keyboard.down(key);
    for (let i = 1; i < times; i += 1) {
      await wait(30);
      await page.keyboard.down(keysDown.at(-1));
    }
    for (const key of keysDown.toReversed()) await page.keyboard.up(key);
    const end = keysDown.includes('Shift') ? known.at(-1) : known[0];
    return rests(times >= PRESSES_FOR_ANY_TWO_STEPS ? [end] : known, `${keysDown.join('+')} held for ${times}`);
  };
  await run({ at, was: await note(), note, drag, typeInLink, typeIn, undo, redo, hold });
}];

const twoMoves = (start) => movedAbout({ ...start, href: `${SITE}foxelk` }, async ({ was, drag, undo, redo }) => {
  const one = await drag('elk');
  const two = await drag('fox');
  await undo(one);
  await undo(was);
  await redo(one);
  await redo(two);
});

const movesAndTyping = {
  'a word dragged from the link and typed back there by hand is undone alone': movedAbout({ ...headed('title', 4), href: `${SITE}fox` }, async ({ was, drag, typeInLink, undo }) => {
    const moved = await drag('fox');
    await typeInLink('fox');
    await undo(moved);
    await undo(was);
  }),
  'a word dragged from the link, typed back and deleted there by hand comes back alone': movedAbout({ ...headed('title', 4), href: `${SITE}fox` }, async ({ at, was, note, drag, typeInLink, undo }) => {
    const moved = await drag('fox');
    const typed = await typeInLink('fox');
    await pickInLink(at, SITE.length);
    await at.page.keyboard.press('Delete');
    await note();
    await undo(typed);
    await undo(moved);
    await undo(was);
  }),
  'a letter typed in the tagline after a word was dragged from the link into the title is undone alone': movedAbout({ ...headed('title', 4), href: `${SITE}fox` }, async ({ was, drag, typeIn, undo }) => {
    const moved = await drag('fox');
    await typeIn('sub', 'q');
    await undo(moved);
    await undo(was);
  }),
  'two words dragged from the link into the title go back and forth one by one': twoMoves({ ...headed('sub', 60), title: 'wolves and moons' }),
  'two words dragged from the link into the text go back and forth one by one': twoMoves({ md: 'moss lark fern' }),
  'a word dragged from the link, undone and typed over there does not come with a redo': movedAbout({ ...headed('title', 4), href: `${SITE}fox` }, async ({ was, drag, typeInLink, undo, redo }) => {
    const moved = await drag('fox');
    await undo(was);
    const typed = await typeInLink('q');
    if (LINUX_WEBKIT_KEEPS_OLD_REDOS) {
      await redo(JSON.stringify([...JSON.parse(moved).slice(0, -1), JSON.parse(typed).at(-1)]));
      await undo(typed);
    } else await redo(typed);
    await undo(was);
  }),
  'a letter dragged from the link, undone and typed by hand where it lay takes no other step along': movedAbout({ ...headed('title', 2), href: `${SITE}k` }, async ({ was, drag, typeInLink, typeIn, undo, redo }) => {
    await drag('k');
    await undo(was);
    const typed = await typeIn('title', 'k');
    const both = await typeInLink('q');
    await undo(typed);
    await undo(was);
    await redo(typed);
    await redo(both);
  }),
  'a held undo and a held redo after a word was dragged from the link end in a whole state': movedAbout({ ...headed('title', 4), href: `${SITE}fox` }, async ({ drag, typeIn, hold }) => {
    await typeIn('sub', 'q');
    await drag('fox');
    for (const [back, forth] of [[3, 2], [2, 3], [6, 6]]) {
      await hold([mod, 'z'], back);
      await hold([mod, 'Shift', 'z'], forth);
    }
  })
};

const besideSign = (field, sign) => {
  const was = `ab d${sign}efg hij`;
  return [field === 'md' ? { md: was } : { ...headed('sub', 60), [field]: was }, async (at) => {
    const { page } = at;
    const place = FIELDS[field];
    const enterBlock = () => (field === 'md' ? edit(at, FIRST) : enterField(at, field, 0));
    const seen = () => page.locator(place).evaluate((el) => el.textContent.replace(/\u00a0/g, ' '));
    const saved = () => at.api.draft.blocks.find((b) => b.id === FIRST)[field];
    await enterBlock();
    const from = await boxSpot(at, 'b', 0, place);
    await pickInBox(at, 'b', 'b', place);
    await mouseDrag(at, from, await boxSpot(at, 'efg', 0, place));
    expect((await seen()) !== was, 'the letter moved');
    await page.keyboard.press(`${mod}+z`);
    await until(async () => (await seen()) === was, 'the undo puts the letter back');
    await wait(300);
    await page.keyboard.type('Q');
    const now = await seen();
    expect([`ab d${sign}Qefg hij`, `aQ d${sign}efg hij`].includes(now), `the text is ${JSON.stringify(now)}`);
    await until(() => saved() === now, `the text is saved, not ${JSON.stringify(saved())}`);
    expect(at.api.refused === 0, `${at.api.refused} saves were refused`);
    await enter(at);
    await enterBlock();
    expect((await seen()) === now, `a reload shows ${JSON.stringify(await seen())}`);
  }];
};

const linePlace = ({ page }, line) =>
  page.locator(box(FIRST)).evaluate((el, n) => {
    const { left, top, height } = el.children[n].getBoundingClientRect();
    return { x: left + 3, y: top + height / 2 };
  }, line);

const fromOutside = ({ page }) =>
  page.evaluate(async () => {
    const frame = Object.assign(document.createElement('iframe'), { srcdoc: '<!doctype html><body style="margin: 20px"><p id="words">elk</p>' });
    frame.style.cssText = 'position: fixed; left: 10px; bottom: 10px; width: 200px; height: 100px; z-index: 2147483647; background: white';
    await new Promise((done) => {
      frame.onload = done;
      document.body.append(frame);
    });
    const words = frame.contentDocument.querySelector('#words');
    frame.contentWindow.getSelection().selectAllChildren(words);
    const [outer, inner] = [frame, words].map((one) => one.getBoundingClientRect());
    return { x: outer.left + inner.left + 8, y: outer.top + inner.top + inner.height / 2 };
  });

const refusedDrop = (line) => [topped(3), async (at) => {
  await stand(at, EMPTY);
  await edit(at, FIRST, 3);
  const was = await stands(at, FIRST);
  const { saves: sent } = at.api;
  const from = await fromOutside(at);
  await mouseDrag(at, from, await linePlace(at, line));
  await until(async () => (await heard(at)) === CUT, 'the drop is told');
  same(await stands(at, FIRST), was, 'after the refusal');
  await at.page.locator(box(FIRST)).evaluate((el) => el.focus());
  await at.page.keyboard.type('x');
  await wait(900);
  same(await stands(at, FIRST), was, 'after the next letter');
  expect(at.api.saves === sent && md(at, FIRST) === filled, 'the refusal was saved');
}];

const draggedIn = {
  ...movesAndTyping,
  'words dragged from another page onto an empty line of a full text box change nothing': refusedDrop(1),
  'words dragged from another page onto a line of a full text box change nothing': refusedDrop(2),
  ...Object.fromEntries(Object.entries({ fox: '\u{1F98A}', flag: FLAG, family: FAMILY, 'dark thumb': '\u{1F44D}\u{1F3FF}' }).flatMap(([name, sign]) =>
    ['md', 'title', 'sub'].map((field) => [`a letter dragged behind a ${name} in the ${field} and undone leaves the ${name} whole for the next letter`, besideSign(field, sign)])
  )),
  'a word picked with a double click and dragged into the site name of the link moves whole': betweenLetters(SITE, 'lark', 10, { twice: true }),
  'a word picked with a double click and dragged into the link that makes it just as long as it may be moves': betweenLetters(`${SITE}wolves`, linkRest(494), -1, { twice: true }),
  'a word picked with a double click and dragged into the scheme of the link stays in the box too': betweenLetters(SITE, 'lark', 4, { twice: true, mark: NO_START }),
  'a word dragged into the link between picked letters replaces none of them': betweenLetters(`${SITE}wolves`, 'lark', 24, { picked: [21, 27] }),
  'a word dragged into the link when all of it is picked replaces nothing': betweenLetters(`${SITE}wolves`, 'lark', 10, { picked: [0, 27] }),
  'a word dragged into the picked scheme of the link stays in the box too': betweenLetters(`${SITE}wolves`, 'lark', 4, { picked: [0, 8], mark: NO_START }),
  'a text dragged into picked letters of the link that makes it too long stays in the box too': betweenLetters(`${SITE}wwwww`, linkRest(500), 23, { picked: [21, 26], mark: TOO_LONG }),
  'a word dragged from the text box into the link and undone is saved as shown': undone('md', 'href', 'lark'),
  'a word dragged from the text box into the link, undone with the caret in the box, is saved as shown': undone('md', 'href', 'lark', 'text'),
  'a bold word dragged from the text box into the link, undone, redone and undone, is saved as shown': undone('md', 'href', 'bold elk', 'redo'),
  'a word dragged from the title into the tagline, undone, redone and undone, is saved as shown': undone('title', 'sub', 'wolves', 'redo'),
  'a word dragged from the tagline into the title and undone is saved as shown': undone('sub', 'title', 'wolves'),
  'a word dragged from the title into the link and undone is saved as shown': undone('title', 'href', 'wolves'),
  'a word dragged from the tagline into the link and undone is saved as shown': undone('sub', 'href', 'wolves'),
  'a word dragged from the title into the link, undone, redone and undone, is saved as shown': undone('title', 'href', 'wolves', 'redo', `${SITE}moss`),
  'a word dragged from the link into the title and undone is saved as shown': undone('href', 'title', 'fox', '', `${SITE}fox`),
  'a word dragged from the link into the tagline, undone, redone and undone, is saved as shown': undone('href', 'sub', 'fox', 'redo', `${SITE}fox`),
  'a word dragged from the link into the text, undone, redone and undone, is saved as shown': undone('href', 'md', 'fox', 'redo', `${SITE}fox`),
  ...Object.fromEntries(
    [['title', 'tagline'], ['sub', 'title']].flatMap(([from, to]) =>
      [5, 6].map((free) => [`a word of 5 letters dragged from the ${from === 'sub' ? 'tagline' : from} into a ${to} with ${free} places free is in one place only`, justFits(from, free)])
    )
  ),
  'cdp: a word dragged with the copy key into a tagline with room for just it stays in the title too': justFits('title', 5, true),
  'a text dragged into the link that makes it just as long as it may be moves': intoLink(SITE, linkRest(500), ''),
  'a text dragged into the link that makes it one letter too long stays in the box too': intoLink(SITE, linkRest(501), TOO_LONG),
  'a text dragged into the link that makes it far too long stays in the box too': intoLink(SITE, linkRest(1200), TOO_LONG),
  'a text dragged into the link that makes it too long, undone and done again, stays in the box too': intoLink(SITE, linkRest(501), TOO_LONG, async (at, both, boxed, rest) => {
    await at.page.keyboard.press(`${mod}+z`);
    await link(at, SITE, '', SITE);
    await at.page.keyboard.press(`${mod}+Shift+z`);
    await link(at, both, TOO_LONG, SITE);
    expect((await boxed()) === rest, 'the box keeps the words');
  }),
  'words dragged into the link that make no address stay in the box too': intoLink('', 'my shop', SPACED),
  'a text dragged into the link stays in the box when the link is made shorter': intoLink(SITE, linkRest(501), TOO_LONG, async (at, both, boxed, rest) => {
    await at.page.keyboard.press('ArrowRight');
    await at.page.keyboard.press('Backspace');
    await link(at, both.slice(0, -1), '', both.slice(0, -1));
    expect((await boxed()) === rest, 'the box keeps the words');
  }),
  'words dragged from the link onto a full text box stay in the link': fromLink('wolves', 0, ''),
  'words dragged from the link onto a nearly full text box stay in the link': fromLink('wolves', 4, 'wolv'),
  'words dragged from the link into a text box with room for them move': fromLink('wolves', 300, 'wolves'),
  'words dragged from the link with a flag that does not fit stay whole': fromLink(`elk${FLAG}`, 6, 'elk'),
  'a bold word dragged inside a full text box stays when it would get too long': inBox('elk', 'elk', 'fern'),
  'a word dragged into a heading of a full text box stays when it would get too long': inBox('lark', 'lark', 'head'),
  'lines dragged inside a full text box stay when they would get too long': inBox('lark', 'bold', 'head', undefined, false),
  'lines dragged inside a full text box move when they get no longer': inBox('lark', 'elk', 'head', /^moss end\n+\**big he\**lark fern\n+the \**bold elkad\**\n/),
  'a double-clicked word dragged inside the text keeps the spaces of the browser': [TWO_LINES, async (at) => {
    await edit(at, FIRST);
    const spot = await boxSpot(at, 'lark', 1);
    await at.page.mouse.dblclick(spot.x, spot.y);
    await wait(700);
    await mouseDrag(at, spot, await boxSpot(at, 'otter', 2));
    await until(() => /^moss fern\n\nriver ot ?lark ?ter stone$/.test(md(at, FIRST)), `the word moved, saved is ${md(at, FIRST)}`);
  }],
  'a plain word dragged inside a full text box moves': inBox('lark', 'lark', 'end', /^moss[ \u00a0]{1,2}fern\n+the \**bold elk\** e\w*lark\w*d\n/),
  ...Object.fromEntries([['a word', 'lark', 'moss fern\n'], ['all of a bold text', 'bold elk', 'moss lark fern\n\nthe end\n']].map(([what, word, left]) => [
    `${what} dragged from the text box into the link is saved in both`,
    [{ md: spotted(0), href: SITE }, async (at) => {
      await edit(at, FIRST);
      const spot = await boxSpot(at, word, 1);
      await pickInBox(at, word, word);
      const { x, y, width, height } = await at.page.locator(LINK).boundingBox();
      await mouseDrag(at, spot, { x: x + width - 12, y: y + height / 2 });
      await until(() => decodeURI(href(at)) === `${SITE}${word}`, `the link is saved, not ${href(at)}`);
      await until(() => md(at, FIRST).replace(/ +/g, ' ').startsWith(left), `the box is saved, not ${md(at, FIRST).slice(0, 40)}`);
    }]
  ])),
  ...Object.fromEntries([['a full', 0, ''], ['a roomy', 300, 'wolves']].map(([how, free, arrives]) => [
    `a word dragged from another text field onto ${how} text box is in one of the two`,
    [spotted(free), async (at) => {
      await edit(at, FIRST);
      const from = await at.page.evaluate(() => {
        const field = Object.assign(document.createElement('div'), { id: 'other-field', contentEditable: 'true', textContent: 'wolves' });
        field.style.cssText = 'position: fixed; left: 8px; top: 8px; width: 160px; z-index: 2147483647; background: black; color: white';
        document.querySelector('#about-block-modal').append(field);
        field.focus();
        getSelection().selectAllChildren(field);
        const { left, top, height } = field.getBoundingClientRect();
        return { x: left + 12, y: top + height / 2 };
      });
      await mouseDrag(at, from, await boxSpot(at, 'fern', 2));
      const left = await at.page.locator('#other-field').textContent();
      expect(left === (arrives ? '' : 'wolves'), `the other field has ${JSON.stringify(left)}`);
      const now = await boxLetters(at);
      expect(now.startsWith(`moss lark fe${arrives}rn\n`), `the box has ${now.slice(0, 30)}`);
    }]
  ]))
};

const moveInBox = ({ start, first, last, grab = first, to, letter = 2, after, lands, copy = false }) => [start, async (at) => {
  const { page } = at;
  const shown = () => page.locator(box(FIRST)).evaluate((el) => [...el.querySelectorAll('p,li,blockquote')].map((line) => line.innerText.replace(/\s+/g, ' ').trim()).join('|'));
  const lines = (text) => text.replace(/\[([^\]]*)\]\([^)]*\)|\{lg\|([^}]*)\}/g, '$1$2').split(/\n\n|\n(?=- )/).map((line) => line.replace(/^(?:- |> )|\*\*|~~/g, '').replace(/\s+/g, ' ').trim()).join('|');
  const holds = async (text, what) => {
    await until(() => md(at, FIRST) === text, what).catch((e) => {
      throw new Error(`${e.message}, saved is ${JSON.stringify(md(at, FIRST).slice(0, 80))}`);
    });
    expect((await shown()) === lines(text), `${what}, the box shows ${(await shown()).slice(0, 80)}`);
  };
  await edit(at, FIRST);
  await listen(at);
  const spot = await boxSpot(at, grab, 1);
  await pickInBox(at, first, last);
  const chosen = await pickedWords(at);
  const key = copy && (await page.evaluate(() => (/Mac/i.test(navigator.platform) ? 'Alt' : 'Control')));
  if (key) await page.keyboard.down(key);
  await mouseDrag(at, spot, await boxSpot(at, to, letter));
  if (key) await page.keyboard.up(key);
  await holds(after, 'the words are where they were dropped');
  expect((await pickedWords(at)) === (lands ?? chosen), `picked is ${await pickedWords(at)}`);
  await says(at, '', 0);
  await page.keyboard.press(`${mod}+z`);
  await holds(start, 'one undo brings the words back');
  expect((await pickedWords(at)) === chosen, `after the undo picked is ${await pickedWords(at)}`);
  await page.keyboard.press(`${mod}+Shift+z`);
  await holds(after, 'the redo moves the words again');
}];

const MARKED = 'moss lark fern\n\nthe **bold elk** end';
const OVER_BREAK = { first: 'fern', last: 'river' };
const BOTH_SPACES = { start: 'moss ~~the~~ bold end\n\nriver otter', first: ' ', last: ' bold ', grab: 'the', to: 'otter' };
const movedInBox = {
  'plain and struck words dragged away with the space on both sides leave one space': moveInBox({ ...BOTH_SPACES, after: 'moss end\n\nriver ot ~~the~~ bold ter' }),
  'words over a line break dragged away with the space on both sides leave one space': moveInBox({ start: 'moss lark\n\nfern elk\n\nriver otter', first: ' lark', last: 'fern ', to: 'otter', after: 'moss elk\n\nriver ot lark\n\nfern ter' }),
  'plain and struck words dragged with their spaces between two words stand one space apart': moveInBox({ ...BOTH_SPACES, letter: 0, lands: 'the bold ', after: 'moss end\n\nriver ~~the~~ bold otter' }),
  'words over a line break that are written again while they are dragged stay': [TWO_LINES, async (at) => {
    await edit(at, FIRST);
    const { page } = at;
    await page.evaluate(() => {
      window.thrown = [];
      addEventListener('error', (e) => window.thrown.push(e.message));
    });
    const was = await boxLetters(at);
    const [from, to] = [await boxSpot(at, 'fern', 1), await boxSpot(at, 'stone', 2)];
    await pickInBox(at, 'fern', 'river');
    await mouseDrag(at, from, to, () => page.locator(box(FIRST)).evaluate((el) => el.replaceChildren(...[...el.childNodes].map((line) => line.cloneNode(true)))));
    expect((await boxLetters(at)) === was, `the box has ${await boxLetters(at)}`);
    const thrown = await page.evaluate(() => window.thrown);
    expect(thrown.length === 0, `the page threw ${thrown}`);
    await kept(at, FIRST, false);
    expect(at.api.saves === 0 && md(at, FIRST) === TWO_LINES, `saved is ${md(at, FIRST)}`);
  }],
  'words over a line break dragged further on in their last line arrive': moveInBox({ start: TWO_LINES, ...OVER_BREAK, to: 'stone', after: 'moss lark otter stfern\n\nriverone' }),
  'words over a line break dragged into the next word of their last line arrive': moveInBox({ start: TWO_LINES, ...OVER_BREAK, to: 'otter', letter: 1, after: 'moss lark ofern\n\nrivertter stone' }),
  'words over a line break dragged into their first line arrive': moveInBox({ start: TWO_LINES, ...OVER_BREAK, to: 'lark', after: 'moss lafern\n\nriverrk otter stone' }),
  'words over two line breaks dragged further on in their last line arrive': moveInBox({ start: 'moss lark\n\nfern\n\nriver otter', first: 'lark', last: 'river', to: 'otter', after: 'moss otlark\n\nfern\n\nriverter' }),
  'words over a line break in one paragraph dragged further on arrive': moveInBox({ start: 'moss lark\nriver otter', first: 'lark', last: 'river', to: 'otter', after: 'moss otlark\nriverter' }),
  'words over two list items dragged further on in the second arrive': moveInBox({ start: '- moss lark\n- river otter\n- last', first: 'lark', last: 'river', to: 'otter', after: '- moss otlark\n- riverter\n- last' }),
  'words over a quote and a line dragged further on in the line arrive': moveInBox({ start: '> moss lark\n\nriver otter', first: 'lark', last: 'river', to: 'otter', after: '> moss otlark\n\nriverter' }),
  'words over a line break dragged further on inside a full text box arrive': moveInBox({ start: `${TWO_LINES}\n\n${words(MAX - TWO_LINES.length - 2)}`, ...OVER_BREAK, to: 'stone', after: `moss lark otter stfern\n\nriverone\n\n${words(MAX - TWO_LINES.length - 2)}` }),
  'cdp: words over a line break dragged with the copy key stay in their place too': moveInBox({ start: TWO_LINES, ...OVER_BREAK, to: 'stone', copy: true, after: 'moss lark fern\n\nriver otter stfern\n\nriverone' }),
  'plain and bold words dragged into another line do not break it': moveInBox({ start: MARKED, first: 'the', last: 'bold', to: 'lark', after: 'moss lathe **bold**rk fern\n\n**elk** end' }),
  'bold and plain words dragged into another line do not break it': moveInBox({ start: MARKED, first: 'elk', last: 'end', to: 'lark', after: 'moss la**elk** endrk fern\n\nthe **bold**' }),
  'plain and struck words dragged into a bold word do not break its line': moveInBox({ start: 'the ~~elk~~ end\n\nmoss **lark** fern', first: 'the', last: 'elk', to: 'lark', after: 'end\n\nmoss **la**the ~~elk~~**rk** fern' }),
  'plain and bold words dragged into a link do not break its line': moveInBox({ start: 'the **elk** end\n\nmoss [lark](https://fern.example/a) fern', first: 'the', last: 'elk', to: 'lark', after: 'end\n\nmoss [la](https://fern.example/a)the **elk**[rk](https://fern.example/a) fern' }),
  'plain and sized words dragged into another line do not break it': moveInBox({ start: 'the {lg|elk} end\n\nmoss lark', first: 'the', last: 'elk', to: 'lark', after: 'end\n\nmoss lathe {lg|elk}rk' }),
  'plain and bold words dragged along their own line do not break it': moveInBox({ start: 'the **bold elk** end moss', first: 'the', last: 'bold', to: 'moss', after: '**elk** end mothe **bold**ss' }),
  'cdp: plain and bold words dragged with the copy key do not break the line': moveInBox({ start: MARKED, first: 'the', last: 'bold', to: 'lark', copy: true, after: `moss lathe **bold**rk fern\n\nthe **bold elk** end` })
};

const fromTitle = (text, site, saved = site) => [{ ...headed('title', 40), href: GOOD }, async (at) => {
  const { page } = at;
  await enterField(at, 'title', 0);
  await page.keyboard.type('q');
  await page.locator(LINK).focus();
  await page.locator(LINK).evaluate((el) => el.select());
  await page.keyboard.insertText(text);
  await enterField(at, 'title', 3);
  await until(async () => (await linkNow(at))[0] === site && href(at) === saved, 'the clean address is shown and saved');
  for (const [key, times, want] of [['z', 1, GOOD], ['Shift+z', 3, site], ['z', 3, GOOD], ['Shift+z', 1, site]]) {
    for (let i = 0; i < times; i += 1) {
      await page.keyboard.press(`${mod}+${key}`);
      await wait(150);
      const [now] = await linkNow(at);
      expect([GOOD, site].includes(now), `the link is ${now} after ${key}`);
    }
    if (times === 3 || want === GOOD) await until(async () => (await linkNow(at))[0] === want, `${key} shows ${want}`);
    await until(async () => href(at) === ((await linkNow(at))[0] === site ? saved : GOOD), `${key} saves what is shown`);
  }
}];

const signs = Object.fromEntries(
  [['flag', FLAG], ['family', FAMILY], ['dark thumb', '\u{1F44D}\u{1F3FF}'], ['loose accent', 'e\u0301'], ['key cap', '1\ufe0f\u20e3']].map(([name, sign]) => [
    `a ${name} at the limit goes in whole or not at all`,
    [words(MAX - 2 - sign.length), async (at) => {
      await edit(at, FIRST);
      await paste(at, FIRST, `abc${sign}`);
      await saves(at, `${words(MAX - 2 - sign.length)}abc`);
      await at.page.keyboard.press('Backspace');
      await at.page.keyboard.insertText(sign);
      await saves(at, `${words(MAX - 2 - sign.length)}ab${sign}`);
    }]
  ])
);

const tests = {
  ...titles('title'),
  ...titles('sub'),
  ...full('title'),
  ...full('sub'),
  ...plates,
  ...dropped,
  ...draggedIn,
  ...movedInBox,
  ...signs,
  'link: an address over the limit stays whole, is marked and is not saved': ['odd', async (at) => {
    await edit(at, FIRST);
    await enterLink(at, address(500));
    await link(at, address(500), '', address(500));
    await at.page.keyboard.press('End');
    await at.page.keyboard.type('S');
    await link(at, `${address(500)}S`, TOO_LONG, '');
    await at.page.keyboard.press('Backspace');
    await link(at, address(500), '', address(500));
    await enterLink(at, address(5000));
    await link(at, address(5000), TOO_LONG, '');
  }],
  'link: a long address typed key by key is not cut': ['odd', async (at) => {
    await edit(at, FIRST);
    await at.page.locator(LINK).focus();
    await at.page.keyboard.type(address(521));
    await link(at, address(521), TOO_LONG, '');
  }],
  'link: the mark names the real reason': ['odd', async (at) => {
    await edit(at, FIRST);
    const japanese = `https://ja.example/wiki/${'あ'.repeat(60)}`;
    await enterLink(at, japanese);
    await link(at, japanese, TOO_LONG, '');
    const bare = address(496, 'shop.example/item?id=');
    await enterLink(at, bare);
    await link(at, bare, TOO_LONG, '');
    const why = [
      ['ftp://shop.example/a', NO_START],
      ['my shop.example', SPACED],
      ['ann@shop.example', NO_START],
      ['https://my shop.example/', SPACED],
      ['https://ann:pw@shop.example/', 'take out the name before @'],
      ['https://shop.example:99999/', BAD_PORT],
      ['https://shop.example:x/', BAD_PORT],
      ['https://shop.example: 80/', BAD_PORT],
      ['https://shop.example:80:80/', BAD_PORT],
      ['https://', NO_SITE],
      ['https://1.2.3.999/', BAD_SITE]
    ];
    for (const [text, words] of why) {
      await enterLink(at, text);
      await link(at, text, words, '');
    }
    await enterLink(at, 'shop.example/a');
    await link(at, 'shop.example/a', '', 'https://shop.example/a');
    await enterLink(at, 'shop.example:8080/a');
    await link(at, 'shop.example:8080/a', '', 'https://shop.example:8080/a');
  }],
  'link: a sign nobody sees in the start is left out of the saved and the published link': ['odd', async (at) => {
    const seen = 'https://shop.example/';
    await edit(at, FIRST);
    for (const enter of [typeLink, pasteLink]) {
      for (const text of ['\u200bhttps://shop.example/', 'ht\u00adtps://shop.example/', 'https\u200b://shop.example/', '\u200ehttps://shop.example/']) {
        await enterLink(at, '');
        await enter(at, text);
        await link(at, text, '', seen);
      }
    }
    await publish(at);
    sameJson(await publicLinks(at), [seen], 'the links of the published page');
  }],
  'link: a pair of quotes or brackets around the whole address is left out of the saved and the published link': ['odd', async (at) => {
    const wiki = 'https://shop.example/moss_(plant)';
    await edit(at, FIRST);
    for (const enter of [typeLink, pasteLink]) {
      for (const [text, saved] of [['("shop.example")', 'https://shop.example/'], ['\u201chttps://shop.example\u201d', 'https://shop.example/'], [`(${wiki})`, wiki]]) {
        await enterLink(at, '');
        await enter(at, text);
        await link(at, text, '', saved);
      }
    }
    await publish(at);
    sameJson(await publicLinks(at), [wiki], 'the links of the published page');
    await at.page.locator('#about-edit').click();
    await edit(at, FIRST);
    await link(at, wiki, '', wiki);
  }],
  'link: a closing sign behind the site name is left out, and another sign in it is marked': ['odd', async (at) => {
    const wrong = [['https://shop.example,', BAD_SITE, ''], ['https://sh(op.example/a', BAD_SITE, '']];
    await edit(at, FIRST);
    for (const enter of [typeLink, pasteLink]) {
      for (const [text, words, saved] of [['shop.example"', '', 'https://shop.example/'], ...wrong, ['https://shop.example)', '', 'https://shop.example/']]) {
        await enterLink(at, '');
        await enter(at, text);
        await link(at, text, words, saved);
      }
    }
    await publish(at);
    sameJson(await publicLinks(at), ['https://shop.example/'], 'the links of the published page');
  }],
  'link: a page saved with a sign in the site name keeps that link until it is changed': [{ md: 'odd', href: OLD_SITE }, (at) => keepsOld(at, OLD_SITE, BAD_SITE)],
  'link: every engine marks the same site names': ['odd', async (at) => {
    await edit(at, FIRST);
    for (const [text, words, saved] of [['https://sh%21op.example/', BAD_SITE, ''], ['https://M\u00dcNCHEN.example/', '', 'https://xn--mnchen-3ya.example/'], ['https://sh*op.example/', BAD_SITE, ''], ['https://[::1])', '', 'https://[::1]/']]) {
      await enterLink(at, text);
      await link(at, text, words, saved);
    }
  }],
  'link: the field shows the saved address once it is left, and what was typed while it is marked': ['odd', async (at) => {
    const site = 'https://shop.example/';
    const texts = ['https://shop.example)', '"https://shop.example"', 'shop.example', '\u200bhttps://shop.example/'];
    await edit(at, FIRST);
    for (const [i, [how, leave]] of Object.entries(LEAVES).entries()) {
      const text = texts[i % texts.length];
      await enterLink(at, '');
      await typeLink(at, text);
      await linkIs(at, [text, text.length, text.length, true], `before ${how}`);
      await wait(1000);
      await until(() => href(at) === site, `the link is saved before ${how}`);
      const { saves } = at.api;
      await leave(at);
      await until(async () => (await linkNow(at))[0] === site, `the field shows the saved address after ${how}`);
      await wait(900);
      expect(at.api.saves === saves && href(at) === site, `${how} saved the link again`);
    }
    await typeLink(at, 'a');
    await linkIs(at, [`${site}a`, site.length + 1, site.length + 1, true], 'typed on in');
    await until(() => href(at) === `${site}a`, 'the letter behind the clean address is saved');
    await enterLink(at, 'https//shop.example)');
    await at.page.keyboard.press('Tab');
    await link(at, 'https//shop.example)', BAD_START, '');
  }],
  'link: the letters and the caret stay while a closing sign is typed and typed on behind': ['odd', async (at) => {
    const text = 'https://shop.example)';
    await edit(at, FIRST);
    await typeLink(at, text);
    await wait(900);
    await linkIs(at, [text, text.length, text.length, true], 'at rest with the caret in it');
    await at.page.keyboard.press('ArrowLeft');
    await at.page.keyboard.press('Shift+ArrowLeft');
    await linkIs(at, [text, text.length - 2, text.length - 1, true], 'with a letter picked');
    for (let i = 0; i < 2; i += 1) await at.page.keyboard.press('ArrowRight');
    await at.page.keyboard.type('/a');
    await link(at, `${text}/a`, BAD_SITE, '');
    await at.page.keyboard.press('Tab');
    await linkReads(at, `${text}/a`, 'left with a mark');
    await at.page.locator(LINK).evaluate((el) => {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
    for (let i = 0; i < 2; i += 1) await at.page.keyboard.press('Backspace');
    await link(at, text, '', 'https://shop.example/');
  }],
  'link: one undo after the field was left brings the link before, one redo the clean one': [{ md: 'odd', href: GOOD }, async (at) => {
    const { page } = at;
    await edit(at, FIRST);
    await page.locator(LINK).focus();
    await page.keyboard.press('Tab');
    await wait(900);
    expect(at.api.saves === 0 && (await page.locator('#about-undo').isDisabled()), 'a look at the link made a step or a save');
    const step = async (key, want, kept = want) => {
      await page.keyboard.press(key);
      await until(() => href(at) === kept, `${key} saves ${kept}`);
      await linkReads(at, want, `after ${key}`);
    };
    for (const [text, site, saved = site] of [['https://shop.example)', 'https://shop.example/'], ['M\u00dcNCHEN.example', LETTERED, CODED]]) {
      await page.locator(LINK).focus();
      await page.locator(LINK).evaluate((el) => el.select());
      await page.keyboard.insertText(text);
      await until(() => href(at) === saved, 'the link is saved');
      await page.keyboard.press('Tab');
      await linkReads(at, site, 'after tab');
      await step(`${mod}+z`, GOOD);
      expect(await page.locator('#about-undo').isDisabled(), 'the leave is a step of its own');
      await step(`${mod}+Shift+z`, site, saved);
      await step(`${mod}+z`, GOOD);
    }
  }],
  "link: the browser's undo and redo from the title bring a left link back and forth whole": fromTitle('https://shop.example)', 'https://shop.example/'),
  "link: the browser's undo and redo from the title bring a site name in letters back and forth": fromTitle('m\u00fcnchen.example', LETTERED, CODED),
  'link: another window takes the focus and gives it back, and the letters, the caret and the undo stay': ['odd', async (at) => {
    const text = 'shop.example';
    const { page } = at;
    await edit(at, FIRST);
    await typeLink(at, text);
    await wait(900);
    await awayAndBack(at, (when) => linkIs(at, [text, text.length, text.length, true], when));
    await page.keyboard.press('Shift+ArrowLeft');
    await awayAndBack(at, (when) => linkIs(at, [text, text.length - 1, text.length, true], `with a letter picked, ${when}`));
    await page.keyboard.press('ArrowRight');
    await page.keyboard.type('/a');
    await link(at, `${text}/a`, '', `https://${text}/a`);
    await page.keyboard.press(`${mod}+z`);
    await wait(900);
    const [now] = await linkNow(at);
    expect(now !== `${text}/a` && text.startsWith(now), `the undo leaves ${now}`);
    expect(href(at) === (now && `https://${now}/`), `the undo is saved as ${href(at)}`);
  }],
  'link: a left field shows the site name in letters, and the coded one is saved': [{ md: 'odd', href: CODED }, async (at) => {
    const { page } = at;
    const mixed = 'https://xn--shp-ted.example/';
    await edit(at, FIRST);
    await linkReads(at, LETTERED, 'on an old page');
    await page.locator(LINK).focus();
    await page.keyboard.press('Tab');
    await wait(900);
    await linkReads(at, LETTERED, 'after a look');
    expect(at.api.saves === 0 && (await page.locator('#about-undo').isDisabled()), 'a look at the old link made a step or a save');
    for (const [enter, text, shown, saved] of [[typeLink, 'sh\u043ep.example', mixed, mixed], [typeLink, 'm\u00fcnchen.example', LETTERED, CODED], [pasteLink, mixed, mixed, mixed], [pasteLink, 'xn--mnchen-3ya.example', LETTERED, CODED], [typeLink, 'M\u00dcNCHEN.example/a b', `${LETTERED}a%20b`, `${CODED}a%20b`]]) {
      await enterLink(at, '');
      await enter(at, text);
      await link(at, text, '', saved);
      const { saves } = at.api;
      await page.keyboard.press('Tab');
      await linkReads(at, shown, 'after tab');
      await wait(800);
      expect(at.api.saves === saves && href(at) === saved, 'the leave was saved');
    }
  }],
  'link: the preview leads where a save leads, for every kind of link': [[{ ...block(FIRST, 1, 'odd'), href: OLD_SITE }, ...PREVIEWED.map((_, i) => ({ ...block(rowId(i), 1, `row ${i}`), row: 5 + 4 * i }))], async (at) => {
    const { page, api } = at;
    const leaves = async (text) => {
      await enterLink(at, text);
      await page.keyboard.press('Tab');
    };
    for (const [i, [text, saved, shown = saved || text]] of PREVIEWED.entries()) {
      await edit(at, rowId(i));
      for (const words of [text, shown, text]) {
        await leaves(words);
        await linkReads(at, shown, `after ${words}`);
      }
    }
    const want = [[FIRST, OLD_SITE], ...PREVIEWED.flatMap(([, saved], i) => (saved ? [[rowId(i), saved]] : []))];
    const drafted = () => api.draft.blocks.filter((b) => b.href).map((b) => [b.id, b.href]);
    sameJson(await previewLinks(at), want, 'the links of the preview');
    await until(() => JSON.stringify(drafted()) === JSON.stringify(want), `the saved links are those of the preview, they are ${JSON.stringify(drafted())}`);
    await wait(900);
    const { saves } = api;
    sameJson(await previewLinks(at), want, 'the links of the preview once all is saved');
    await wait(900);
    expect(api.saves === saves, 'the preview saved something');
  }],
  'link: the preview leads where a save leads after undo, redo and a duplicate': [{ md: 'odd', href: GOOD }, async (at) => {
    const { page } = at;
    const leads = async (want, when) => sameJson((await previewLinks(at)).map(([, to]) => to), want, `the preview ${when}`);
    const site = 'https://shop.example/';
    await edit(at, FIRST);
    await enterLink(at, 'https://shop.example)');
    await page.keyboard.press('Tab');
    await linkReads(at, site, 'after tab');
    await leads([site], 'after a leave');
    await page.locator('#about-undo').click();
    await leads([GOOD], 'after an undo');
    await page.locator('#about-redo').click();
    await leads([site], 'after a redo');
    await edit(at, FIRST);
    await page.locator('#about-duplicate').click();
    await leads([site, site], 'after a duplicate');
    await until(() => at.api.draft.blocks.filter((b) => b.href === site).length === 2, 'both links are saved');
  }],
  'link: a start that is typed wrong is marked, and neither saved nor published': ['odd', async (at) => {
    await edit(at, FIRST);
    for (const enter of [typeLink, pasteLink]) {
      for (const text of ['https//shop.example', 'https;//shop.example']) {
        await enterLink(at, '');
        await enter(at, text);
        await link(at, text, BAD_START, '');
      }
      await enterLink(at, '');
      await typeLink(at, 'https://');
      await enter(at, 'https://shop.example');
      await link(at, 'https://https://shop.example', TWO_STARTS, '');
    }
    await publish(at);
    sameJson(await publicLinks(at), [], 'the links of the published page');
  }],
  'link: a page saved with the start as the site name keeps that link until it is changed': [{ md: 'odd', href: OLD_LINK }, (at) => keepsOld(at, OLD_LINK, TWO_STARTS)],
  'link: a page saved with only the start as the site name keeps that link until it is changed': [{ md: 'odd', href: OLD_ALONE }, (at) => keepsOld(at, OLD_ALONE, TWO_STARTS)],
  'link: a start typed alone has no site, after a leave, a letter and back, and opened again': readsAll(['https:', 'http:', 'https://', 'http://', 'http', 'https'].map((text) => [text]), NO_SITE),
  'link: a start behind a start stays marked, after a leave, a letter and back, and opened again': readsAll(['https://http', 'http://https', 'http://http', 'https://http/', 'http://https/', 'http://http/', 'https://https', 'https://https/'].map((text) => [text]), TWO_STARTS),
  'link: a typed name with a sign like a part of an address shows its coded form': readsAll(CODED_SIGNS.map(([name, code]) => [`${name}.example`, webName(code)]), ''),
  'link: a coded name with a sign like a part of an address stays coded': readsAll(CODED_SIGNS.map(([, code]) => [`${code}.example`, webName(code)]), ''),
  'link: emoji, a quote and middle dots in their own spelling stay in their signs': readsAll(IN_SIGNS.flatMap(([name, code]) => [name, code, `https://${name}/`].map((text) => [text, `https://${code}/`, `https://${name}/`])), ''),
  'link: a middle dot away from its own spelling shows the coded name': readsAll(DOTS_CODED.flatMap(([name, code]) => [name, code, `https://${code}/`].map((text) => [text, `https://${code}/`])), ''),
  'link: a japanese sign like a slash between latin letters shows the coded name': readsAll(LIKE_SLASH.flatMap(([name, code]) => [name, code].map((text) => [text, `https://${code}/`])), ''),
  'link: a name that looks like another one shows the coded name': readsAll([...LIKE_ANOTHER, ...LIKE_ANOTHER.slice(0, 2).map(([, code]) => [code, code])].map(([text, code]) => [text, `https://${code}/`]), ''),
  'link: a name that does not look like another one stays in its letters': readsAll(LIKE_NONE.map(([name, code]) => [name, `https://${code}/`, `https://${name}/`]), ''),
  'link: a visitor and the preview read coded names on buttons, pictures and galleries': [[block(FIRST, 1, 'odd'), ...OLD_LINKS], async ({ page, phone }) => {
    const want = OLD_LINKS.map((_, i) => `${CODED_SIGNS[i][1]}.example`).sort();
    const reads = async (scope) => {
      const read = new Set();
      await until(async () => {
        for (const name of await page.evaluate((within) => {
          const root = document.querySelector(within);
          const links = [...root.querySelectorAll('a[href*="://xn--"]')].map((one) => one.getAttribute('aria-label') ?? one.textContent.trim());
          for (const el of [document.scrollingElement, root, ...root.querySelectorAll('*')]) {
            if (el.scrollHeight > el.clientHeight + 40) el.scrollTop = el.scrollTop + el.clientHeight + 2 > el.scrollHeight ? 0 : el.scrollTop + el.clientHeight / 2;
          }
          return links;
        }, scope)) read.add(name);
        return read.size >= want.length;
      }, `every link stands in ${scope}, only ${[...read]}`);
      sameJson([...read].sort(), want, `the names read in ${scope}`);
    };
    if (phone) await page.locator('#about-more').click();
    await page.locator('#about-preview').click();
    await page.locator('#about-preview-close').waitFor();
    await reads('dialog:has(#about-preview-close), [role=dialog]:has(#about-preview-close)');
    await page.goto(`${BASE}/about-me/billy`, { waitUntil: 'domcontentloaded' });
    await reads('body');
  }],
  'link: a broken coded site name is marked, and the page is still saved': ['odd', async (at) => {
    await edit(at, FIRST);
    for (const text of ['https://xn--a.example/', 'xn--abc.example']) {
      await enterLink(at, text);
      await link(at, text, BAD_SITE, '');
    }
    await at.page.locator(box(FIRST)).focus();
    await at.page.keyboard.type('words ');
    await until(() => /words/.test(md(at, FIRST)) && href(at) === '', 'the words are saved');
    await enterLink(at, 'https://xn--mnchen-3ya.example/');
    await link(at, 'https://xn--mnchen-3ya.example/', '', 'https://xn--mnchen-3ya.example/');
  }],
  'link: a finger reads the reason of the mark, a mouse opens it': ['odd', async (at) => {
    await edit(at, FIRST);
    if (at.phone) return tellsReasons(at);
    for (const [text, words] of REASONS) {
      await enterLink(at, text);
      await until(async () => (await at.page.locator(LINK).getAttribute('aria-invalid')) === 'true', 'the field is marked');
      expect(!(await at.page.locator(WHY).isVisible()), 'the reason stands there without a mouse on the mark');
      expect((await at.page.locator('[role=tooltip]').count()) === 0, 'a tooltip is open at rest');
      await tooltipTells(at, words);
    }
    await enterLink(at, GOOD);
    await until(async () => (await at.page.locator(`${LINK} ~ *`).count()) === 0, 'nothing is left of the mark');
  }],
  'link: the reason fits in a narrow window and at large text, and a touch tablet has it': ['odd', async (at) => {
    if (at.phone) await at.page.setViewportSize({ width: 1024, height: 768 });
    else await at.page.setViewportSize({ width: 320, height: 640 });
    await textSize(at, 125);
    await edit(at, FIRST);
    await tellsReasons(at);
    if (at.phone) {
      await at.page.setViewportSize({ width: 320, height: 640 });
      await textSize(at, 125);
      await edit(at, FIRST);
      return tellsReasons(at);
    }
    await enterLink(at, REASONS[2][0]);
    await reasonStands(at, TOO_LONG);
    await tooltipTells(at, TOO_LONG);
  }],
  'notice: a paste over the limit is told, and undo takes it back': ['odd', async (at) => {
    await edit(at, FIRST);
    await listen(at);
    await says(at, '', 0);
    await paste(at, FIRST, paths(12000));
    await says(at, CUT);
    await until(() => at.api.saves > 0, 'the paste was saved');
    near(md(at, FIRST).length, 3);
    await at.page.keyboard.press(`${mod}+z`);
    await says(at, '');
    await until(() => md(at, FIRST) === 'odd', 'the undo was saved');
  }],
  'notice: large text on a narrow phone shows the short words and keeps the sentence for a screen reader': ['odd', async (at) => {
    await at.page.setViewportSize({ width: 320, height: 640 });
    await textSize(at, 125);
    await edit(at, FIRST);
    await listen(at);
    const width = await narrow(at, 3);
    await paste(at, FIRST, paths(12000));
    await says(at, CUT);
    await draws(at, FULL, 1);
    await at.page.evaluate((what) => {
      window.turns = 0;
      new MutationObserver((all) => {
        window.turns += all.filter((one) => one.type === 'attributes').length;
      }).observe(document.querySelector(what), { subtree: true, attributeFilter: ['class'] });
    }, notice);
    const sweep = async (from, to) => {
      for (let w = from; w !== to; w += Math.sign(to - from) * 5) await at.page.setViewportSize({ width: w, height: 640 });
      await at.page.setViewportSize({ width: to, height: 640 });
      await wait(200);
      return at.page.evaluate(() => window.turns);
    };
    expect((await sweep(width, 480)) === 1, 'the words went back and forth as the window grew');
    await roomy(at);
    await draws(at, CUT, 2);
    expect((await sweep(480, width)) === 2, 'the words went back and forth as the window shrank');
    await draws(at, FULL, 1);
    await at.page.setViewportSize({ width: 640, height: 320 });
    await wait(200);
    await roomy(at);
    await draws(at, CUT, 2);
    await says(at, CUT);
  }],
  'notice: the words are short before a narrower window is drawn': ['odd', async (at) => {
    await textSize(at, 125);
    await edit(at, FIRST);
    const width = await narrow(at, 3);
    await at.page.setViewportSize({ width: 480, height: 640 });
    await paste(at, FIRST, paths(12000));
    await until(async () => (await heard(at)) === CUT, 'the notice is there');
    await roomy(at);
    await draws(at, CUT, 2);
    await at.page.evaluate((what) => {
      const line = document.querySelector(what);
      window.tallest = 0;
      new ResizeObserver(() => {
        window.tallest = Math.max(window.tallest, Math.round(line.offsetHeight / parseFloat(getComputedStyle(line).lineHeight)));
      }).observe(line.firstElementChild);
    }, notice);
    await wait(200);
    await at.page.evaluate(() => (window.tallest = 0));
    await at.page.setViewportSize({ width, height: 640 });
    await until(async () => (await drawn(at)).text === FULL, 'the short words');
    const tallest = await at.page.evaluate(() => window.tallest);
    expect(tallest > 0 && tallest <= 2, `the notice took ${tallest} lines as the window shrank`);
  }],
  'notice: two lines are enough for the full words': ['odd', async (at) => {
    await at.page.setViewportSize({ width: 320, height: 640 });
    await edit(at, FIRST);
    await listen(at);
    await narrow(at, 2);
    await paste(at, FIRST, paths(12000));
    await says(at, CUT);
    await draws(at, CUT, 2);
    expect((await drawn(at)).lines === 2, 'the words do not take two lines');
  }],
  'notice: a paste that fits says nothing': ['odd', async (at) => {
    await edit(at, FIRST);
    await listen(at);
    await paste(at, FIRST, words(MAX - 3));
    await until(() => md(at, FIRST).length === MAX, 'the paste was saved');
    await says(at, '', 0);
  }],
  'notice: a paste over picked words and the next one are both told': [words(MAX), async (at) => {
    await edit(at, FIRST, 5, 9);
    await listen(at);
    await paste(at, FIRST, 'WXYZ!');
    await says(at, CUT);
    await paste(at, FIRST, 'more');
    await says(at, CUT, 2);
    await kept(at, FIRST);
    expect(md(at, FIRST) === words(MAX).replace('efgh', 'WXYZ'), `saved ${md(at, FIRST).slice(0, 30)}`);
  }],
  'notice: a drop over the limit is told': [words(MAX - 5), async (at) => {
    await edit(at, FIRST);
    await listen(at);
    await reads(at, FIRST, 'drop', 'ghijklm');
    await says(at, CUT);
    await saves(at, `${words(MAX - 5)}ghijk`);
  }],
  'notice: typing on at the limit is told once': [words(MAX - 2), async (at) => {
    await edit(at, FIRST);
    await listen(at);
    await at.page.keyboard.type('gh');
    await says(at, '', 0);
    await wait(500);
    const before = await places(at);
    await at.page.keyboard.type('ijklm');
    await at.page.keyboard.press('Enter');
    await says(at, FULL);
    expect((await places(at)) === before, 'something moved when the notice came');
    await at.page.keyboard.press('Backspace');
    await says(at, '');
    await at.page.keyboard.type('xyz');
    await says(at, FULL, 2);
    await saves(at, `${words(MAX - 2)}gx`);
  }],
  ...Object.fromEntries([['Enter', 'an enter'], ['Space', 'a space']].map(([key, name]) => [
    `notice: ${name} in a full box is left out and told once`,
    [words(MAX), async (at) => {
      await edit(at, FIRST);
      await listen(at);
      const full = await letters(at);
      const lines = () => at.page.locator(box(FIRST)).evaluate((el) => el.children.length);
      const rows = await lines();
      await at.page.keyboard.press(key);
      await at.page.keyboard.press(key);
      await wait(300);
      await says(at, FULL);
      expect((await letters(at)) === full && (await lines()) === rows, `${name} went in`);
      await at.page.keyboard.press('Backspace');
      await says(at, '');
      await saves(at, words(MAX).slice(0, -1));
    }]
  ])),
  'notice: a typed star that needs protecting is told': [words(MAX - 2), async (at) => {
    await edit(at, FIRST);
    await listen(at);
    await at.page.keyboard.type('\\*');
    await says(at, FULL);
  }],
  'notice: bold that does not fit is told': [words(MAX - 3), async (at) => {
    await edit(at, FIRST, 5, 9);
    await listen(at);
    await at.page.keyboard.press(`${mod}+b`);
    await says(at, FULL);
    await at.page.keyboard.type('EF');
    await says(at, '');
  }],
  'notice: a text size that does not fit is told': [words(MAX - 3), async (at) => {
    await edit(at, FIRST, 5, 9);
    await listen(at);
    await at.page.keyboard.press(`${mod}+Shift+Period`);
    await wait(300);
    await says(at, FULL);
    await kept(at, FIRST, false);
    expect(md(at, FIRST) === words(MAX - 3), 'the text changed');
  }],
  'notice: a deletion that leaves the text over the limit is told, and saved once it fits': ['a'.repeat(MAX + 3), async (at) => {
    await edit(at, FIRST);
    await listen(at);
    await at.page.keyboard.press('Backspace');
    await says(at, FULL);
    await at.page.keyboard.press('Backspace');
    await wait(900);
    await says(at, FULL);
    expect(at.api.saves === 0, 'a text over the limit was sent');
    await at.page.keyboard.press('Backspace');
    await says(at, '');
    await saves(at, 'a'.repeat(MAX));
  }],
  'cdp: notice: a composed emoji that has no room is told once': [words(MAX - 6), async (at) => {
    await edit(at, FIRST);
    await listen(at);
    await compose(at, LETTERS.slice(0, 6), '好好好🎉🎉');
    await wait(300);
    await says(at, CUT);
    await saves(at, `${words(MAX - 6)}好好好🎉`);
  }],
  'notice: a cut paste that leaves the text shorter is told again': [words(MAX - 2), async (at) => {
    await edit(at, FIRST);
    await listen(at);
    await paste(at, FIRST, 'ghij');
    await says(at, CUT);
    await edit(at, FIRST, 5, 7);
    await paste(at, FIRST, 'b🎉');
    await says(at, CUT, 2);
    await saves(at, `${words(MAX - 2)}gh`.replace('efgh', 'bgh'));
  }],
  'cdp: notice: a composed word over two lines is told once': [`${words(5000)}\n\n${words(MAX - 5002)}`, async (at) => {
    await edit(at, FIRST, 4999, 5001);
    await listen(at);
    await compose(at, LETTERS.slice(0, 2), '你好吗朋友们');
    await says(at, CUT);
    await kept(at, FIRST);
    expect(md(at, FIRST).length === MAX, `saved ${md(at, FIRST).length}`);
  }],
  'cdp: notice: a composed word over the limit is told once': [words(MAX - 5), async (at) => {
    await edit(at, FIRST);
    await listen(at);
    await compose(at, LETTERS, '你好吗朋友们');
    await says(at, CUT);
    await saves(at, `${words(MAX - 5)}你好吗朋友`);
  }],
  ...Object.fromEntries([[1, '你好'], [3, '你好吗朋友'], [3, '你好吗朋友们一二三四五六']].map(([free, word]) => [
    `cdp: notice: undo of ${word.length} composed signs with ${free} free ends it`,
    [words(MAX - free), async (at) => {
      await edit(at, FIRST);
      await listen(at);
      await compose(at, LETTERS.slice(0, 2), word);
      await says(at, CUT);
      for (const key of ['z', 'Shift+z']) {
        await at.page.keyboard.press(`${mod}+${key}`);
        await wait(400);
        await says(at, '');
      }
      await saves(at, words(MAX - free));
    }]
  ])),
  'cdp: notice: a redo of composed words that fills the box again is told again': [`${words(5000)}\n\n${words(MAX - 5002)}`, async (at) => {
    await edit(at, FIRST, 4999, 5001);
    await listen(at);
    await compose(at, LETTERS.slice(0, 2), '你好吗朋友们');
    await says(at, CUT);
    await at.page.keyboard.press(`${mod}+z`);
    await wait(400);
    await says(at, '');
    await at.page.keyboard.press(`${mod}+Shift+z`);
    await says(at, CUT, 2);
  }],
  ...Object.fromEntries(['paste', 'drop'].map((how) => [
    `notice: a redo of a cut ${how} is told again, and a deletion ends it`,
    [words(MAX - 3), async (at) => {
      await edit(at, FIRST);
      await listen(at);
      await reads(at, FIRST, how, 'ghijklm');
      await says(at, CUT);
      await at.page.keyboard.press(`${mod}+z`);
      await says(at, '');
      await at.page.keyboard.press(`${mod}+Shift+z`);
      await says(at, CUT, 2);
      await at.page.keyboard.press('Backspace');
      await says(at, '', 2);
      await saves(at, `${words(MAX - 3)}gh`);
    }]
  ])),
  'notice: a letter changed in the full box keeps the notice through undo and redo': [words(MAX - 3), async (at) => {
    await edit(at, FIRST);
    await listen(at);
    await paste(at, FIRST, 'ghijklm');
    await says(at, CUT);
    await edit(at, FIRST, 5, 6);
    await at.page.keyboard.type('E');
    await says(at, CUT);
    let times = 1;
    let gone = false;
    for (const [key, letter] of [['z', 'e'], ['Shift+z', 'E']]) {
      await at.page.keyboard.press(`${mod}+${key}`);
      await until(async () => (await letters(at)).includes(` ${letter}fgh`), `the letter is ${letter}`);
      const full = (await letters(at)).length === MAX;
      expect(full || ENGINE === 'webkit', 'the paste was undone with the letter');
      if (full && gone) times += 1;
      gone = !full;
      await says(at, full ? CUT : '', times);
    }
  }],
  ...Object.fromEntries([['before', 0, 19], ['inside the bold word of', 7, 25], ['behind', 13, 30]].map(([where, caret, free]) => [
    `notice: a paste of lines ${where} a heading whose end is cut is told, with undo and redo`,
    [heading(free), async (at) => {
      await edit(at, FIRST, caret);
      await listen(at);
      await paste(at, FIRST, 'alpha one\nbeta two\nomega three');
      await wait(300);
      await says(at, CUT);
      const cut = await letters(at);
      expect(cut.includes('alpha one') && !cut.includes('omega three'), `the box begins ${cut.slice(0, 60)}`);
      await at.page.keyboard.press(`${mod}+z`);
      await says(at, '');
      expect(!(await letters(at)).includes('alpha'), 'the undo left pasted words');
      await at.page.keyboard.press(`${mod}+Shift+z`);
      await says(at, CUT, 2);
      expect((await letters(at)) === cut, 'the redo gave other words');
      await wait(900);
      near(md(at, FIRST).length);
      await enter(at);
      await edit(at, FIRST);
      expect((await letters(at)) === cut, 'a reload shows other words');
    }]
  ])),
  'notice: a paste of lines into a heading that fits says nothing': [heading(100), async (at) => {
    await edit(at, FIRST, 7);
    await listen(at);
    await paste(at, FIRST, 'alpha one\nomega two');
    await wait(300);
    await says(at, '', 0);
    await until(() => md(at, FIRST).startsWith('**head woalpha one**\n\n## **omega twolf** end\n\n'), 'the pasted lines were saved');
  }],
  'notice: a word composed as in safari is told once': [words(MAX - 5), async (at) => {
    await edit(at, FIRST);
    await listen(at);
    await composeEvents(at, FIRST, 'safari', LETTERS, '你好吗朋友们');
    await says(at, CUT);
    await saves(at, `${words(MAX - 5)}你好吗朋友`);
  }],
  'a long paste of many paragraphs is cut and saved': ['twelve chars', async (at) => {
    await edit(at, FIRST);
    await paste(at, FIRST, Array.from({ length: 120 }, (_, i) => `${i} `.padEnd(82, 'word ').slice(0, 81) + 'x').join('\n'));
    await kept(at, FIRST);
    near(md(at, FIRST).length);
  }],
  'a paste of many lines reads the text once': ['one two', async (at) => {
    await edit(at, FIRST, 3);
    once(await reads(at, FIRST, 'paste', Array.from({ length: 300 }, (_, i) => `ore ${i}`).join('\n')));
    await at.page.keyboard.type('!');
    await kept(at, FIRST);
    expect(md(at, FIRST) === `one${Array.from({ length: 300 }, (_, i) => `ore ${i}`).join('\n\n')}! two`, `saved ${md(at, FIRST).slice(-30)}`);
  }],
  'a long paste into a heading with marks is cut, not dropped': ['## head with *it* end', async (at) => {
    await edit(at, FIRST);
    await paste(at, FIRST, `xxx\n${words(MAX)}`);
    await kept(at, FIRST);
    near(md(at, FIRST).length);
  }],
  'a drop of many lines over the limit reads the text once': [words(MAX - 1500), async (at) => {
    await edit(at, FIRST);
    once(await reads(at, FIRST, 'drop', Array.from({ length: 300 }, (_, i) => `ore ${i}`).join('\n')));
    await kept(at, FIRST);
    near(md(at, FIRST).length);
  }],
  'a paste of many lines goes and comes back in one press': ['one two', async (at) => {
    const long = `one${Array.from({ length: 100 }, (_, i) => `ore ${i}`).join('\n\n')} two`;
    await edit(at, FIRST, 3);
    await paste(at, FIRST, Array.from({ length: 100 }, (_, i) => `ore ${i}`).join('\n'));
    await until(() => md(at, FIRST) === long, 'the paste was saved');
    await at.page.keyboard.press(`${mod}+z`);
    await until(() => md(at, FIRST) === 'one two', 'the undo was saved');
    await at.page.keyboard.press(`${mod}+Shift+z`);
    await until(() => md(at, FIRST) === long, 'the redo was saved');
  }],
  'typing is saved after a paste that broke': ['one two', async (at) => {
    await edit(at, FIRST);
    await breaks(at, 'insertText');
    await paste(at, FIRST, ' three');
    await broke(at, 'insertText');
    await at.page.keyboard.type('!');
    await saves(at, 'one two!');
  }],
  'a paste that landed and then broke is saved': ['one two', async (at) => {
    await edit(at, FIRST);
    await breaks(at, 'insertText', true);
    await paste(at, FIRST, ' three');
    await broke(at, 'insertText');
    await saves(at, 'one two three');
  }],
  'typing is saved after taking bold back broke': [words(MAX - 3), async (at) => {
    await edit(at, FIRST, 5, 9);
    await breaks(at, 'undo');
    await at.page.keyboard.press(`${mod}+b`);
    await broke(at, 'undo');
    await at.page.keyboard.type('E');
    await kept(at, FIRST);
  }],
  'typing stays after cutting a commit broke': [words(MAX - 5), async (at) => {
    await edit(at, FIRST);
    await breaks(at, 'insertText');
    await composeEvents(at, FIRST, 'safari', LETTERS, '你好吗朋友们');
    await broke(at, 'insertText');
    await at.page.keyboard.type('ghijk');
    await until(() => md(at, FIRST) === `${words(MAX - 5)}ghijk`, 'the typing was saved');
    await edit(at, FIRST, 5, 6);
    await composeEvents(at, FIRST, 'safari', ['h'], '🎉');
    await wait(100);
    await saves(at, `${words(MAX - 5)}ghijk`);
  }],
  'windows line ends count the same': ['twelve chars', async (at) => {
    await edit(at, FIRST);
    await paste(at, FIRST, Array.from({ length: 400 }, () => 'some words that fill one line').join('\r\n\r\n'));
    await kept(at, FIRST);
    near(md(at, FIRST).length, 4);
  }],
  'a paste into bold sized text counts the marks of each line': ['**{lg|start}** end', async (at) => {
    await edit(at, FIRST, 3);
    await paste(at, FIRST, Array.from({ length: 400 }, () => 'some words that fill one line').join('\n'));
    await kept(at, FIRST);
    near(md(at, FIRST).length, 30);
  }],
  'a paste over picked paragraphs takes their room': [`**${words(3000)}**\n\n${words(3000)}\n\n${words(3000)}`, async (at) => {
    await edit(at, FIRST, 100, 5000);
    await paste(at, FIRST, words(9000));
    await kept(at, FIRST);
    near(md(at, FIRST).length);
  }],
  'emoji are never cut in half and other blocks still save': ['odd', async (at) => {
    await edit(at, FIRST);
    await paste(at, FIRST, '🎉'.repeat(5100));
    await wait(900);
    await edit(at, SECOND);
    await at.page.keyboard.type(' more');
    await until(() => md(at, SECOND) === 'second more', 'the other block was saved');
    await edit(at, FIRST);
    await kept(at, FIRST);
    expect(md(at, FIRST) === `odd${'🎉'.repeat(4998)}`, `saved ${md(at, FIRST).length}`);
  }],
  'typing stops at the limit': [words(MAX - 5), async (at) => {
    await edit(at, FIRST);
    await at.page.keyboard.type('ghijklmnop');
    await kept(at, FIRST);
    expect(md(at, FIRST) === `${words(MAX - 5)}ghijk`, `saved ${md(at, FIRST).slice(-12)}`);
  }],
  'a space before the last letter does not go over': [words(MAX - 1), async (at) => {
    await edit(at, FIRST);
    await at.page.keyboard.type(' yy');
    await kept(at, FIRST, false);
  }],
  'typing in a page of many paragraphs stops at the limit': [`${'ab\n\n'.repeat(2490)}${words(30)}`, async (at) => {
    await edit(at, FIRST);
    await at.page.keyboard.type('ghijklmnopqrstuvwxyz');
    await kept(at, FIRST);
    near(md(at, FIRST).length, 1);
  }],
  'an emoji does not fit in one place': [words(MAX - 1), async (at) => {
    await edit(at, FIRST);
    await at.page.keyboard.insertText('🎉');
    await kept(at, FIRST, false);
    expect(md(at, FIRST) === words(MAX - 1), 'the text changed');
  }],
  'a new line in the middle does not go over': [words(MAX), async (at) => {
    await edit(at, FIRST, 5000);
    await at.page.keyboard.press('Enter');
    await at.page.keyboard.press('Shift+Enter');
    await kept(at, FIRST, false);
  }],
  'bold that fits is saved': [words(MAX - 4), async (at) => {
    await edit(at, FIRST, 5, 9);
    await at.page.keyboard.press(`${mod}+b`);
    await kept(at, FIRST);
    expect(md(at, FIRST).includes('**') && md(at, FIRST).length === MAX, `saved ${md(at, FIRST).slice(0, 30)}`);
  }],
  'bold that does not fit is not shown': [words(MAX - 3), async (at) => {
    await edit(at, FIRST, 5, 9);
    await at.page.keyboard.press(`${mod}+b`);
    await wait(100);
    expect((await at.page.evaluate(() => getSelection().toString())) === 'efgh', 'the picked words changed');
    await at.page.keyboard.type('EFGH');
    await kept(at, FIRST);
    expect(md(at, FIRST) === words(MAX - 3).replace('efgh', 'EFGH'), `saved ${md(at, FIRST).slice(0, 30)}`);
  }],
  'bold switched on before typing at the limit': [words(MAX - 3), async (at) => {
    await edit(at, FIRST);
    await at.page.keyboard.press(`${mod}+b`);
    await at.page.keyboard.type('q');
    await kept(at, FIRST, false);
  }],
  'links count in full': [`[site](https://wolf.example/${'a'.repeat(400)}) ${words(MAX - 440)}`, async (at) => {
    await edit(at, FIRST);
    await at.page.keyboard.type('ghijklmnop'.repeat(3));
    await kept(at, FIRST);
    near(md(at, FIRST).length, 1);
  }],
  'a box with many web addresses is saved after it was opened again': [`hello\n\n${addresses(110)}`, async (at) => {
    await edit(at, FIRST, 0, 5);
    await listen(at);
    await at.page.keyboard.press('Backspace');
    await until(() => !md(at, FIRST).includes('hello'), 'the deletion was saved');
    expect(md(at, FIRST) === addresses(110), `saved ${md(at, FIRST).length} characters`);
    await at.page.keyboard.type('bye');
    await says(at, '', 0);
    await saves(at, `bye\n\n${addresses(110)}`);
  }],
  'web addresses fill a box to its limit and count once': [`hello\n\n${addresses(170)}`, async (at) => {
    await edit(at, FIRST, 0, 5);
    await at.page.keyboard.type('good day');
    await saves(at, `good day\n\n${addresses(170)}`);
  }],
  'typing over picked words at the limit': [words(MAX), async (at) => {
    await edit(at, FIRST, 5, 9);
    await at.page.keyboard.type('WXYZ!');
    await kept(at, FIRST);
    expect(md(at, FIRST) === words(MAX).replace('efgh', 'WXYZ'), `saved ${md(at, FIRST).slice(0, 30)}`);
  }],
  'a full text can still be made shorter': [words(MAX), async (at) => {
    await edit(at, FIRST);
    for (let i = 0; i < 3; i += 1) await at.page.keyboard.press('Backspace');
    await kept(at, FIRST);
    expect(md(at, FIRST) === words(MAX).slice(0, -3).trimEnd(), `saved ${md(at, FIRST).length}`);
  }],
  'a phone keyboard that builds words stops at the limit': [words(MAX - 5), async (at) => {
    await edit(at, FIRST);
    const cdp = await at.context.newCDPSession(at.page);
    for (const text of ['gh', 'ghij', 'ghijkl', 'ghijklm']) await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
    await cdp.send('Input.insertText', { text: 'ghijklm' });
    await kept(at, FIRST);
    near(md(at, FIRST).length, 8);
  }],
  'cdp: a commit over the limit is cut': [words(MAX - 5), async (at) => {
    await edit(at, FIRST);
    await compose(at, LETTERS, '你好吗朋友们');
    await saves(at, `${words(MAX - 5)}你好吗朋友`);
  }],
  'cdp: a commit over picked text is cut': [words(MAX), async (at) => {
    await edit(at, FIRST, MAX - 10, MAX);
    await compose(at, LETTERS.slice(0, 3), '你好吗朋友们一二三四五');
    await saves(at, `${words(MAX).slice(0, -10)}你好吗朋友们一二三四`);
  }],
  'cdp: a commit that fits stays': [words(MAX - 5), async (at) => {
    await edit(at, FIRST);
    await compose(at, LETTERS, '你好吗');
    await saves(at, `${words(MAX - 5)}你好吗`);
  }],
  'cdp: a commit never ends in half an emoji': [words(MAX - 4), async (at) => {
    await edit(at, FIRST);
    await compose(at, ['h', 'ha'], '好🎉🎉');
    await saves(at, `${words(MAX - 4)}好🎉`);
  }],
  'cdp: picked text comes back when nothing fits': [words(MAX), async (at) => {
    await edit(at, FIRST, 5, 6);
    await compose(at, ['h'], '🎉');
    await kept(at, FIRST, false);
    expect(md(at, FIRST) === words(MAX), `saved ${md(at, FIRST).slice(0, 14)}`);
  }],
  'cdp: a commit in the middle is cut in its place': [`${words(5000)}\n\n**${words(MAX - 5011)}**`, async (at) => {
    await edit(at, FIRST, 5010);
    await compose(at, LETTERS, '你好吗朋友们再见');
    const bold = words(MAX - 5011);
    await saves(at, `${words(5000)}\n\n**${bold.slice(0, 10)}你好吗朋友${bold.slice(10)}**`);
  }],
  ...refusals,
  ...composed,
  'bold refused over a pick from the start of a line leaves the pick': [topped(), async (at) => {
    await edit(at, FIRST, 8);
    await at.page.keyboard.press('ArrowRight');
    for (let i = 0; i < 4; i += 1) await at.page.keyboard.press('Shift+ArrowRight');
    const was = await stands(at, FIRST);
    await at.page.keyboard.press(`${mod}+b`);
    await wait(300);
    same(await stands(at, FIRST), was, 'after the refusal');
  }],
  'a paste refused on a new last line leaves the line and the caret on it': [words(MAX - 1), async (at) => {
    await edit(at, FIRST);
    await at.page.keyboard.press('Enter');
    await wait(100);
    const was = await stands(at, FIRST);
    expect(was.heights.length === 2 && was.heights[1] > 5 && was.caret[1][0] === 1, `the new line is ${JSON.stringify([was.heights, was.caret])}`);
    await REFUSED['a pasted link'](at);
    await wait(300);
    same(await stands(at, FIRST), was, 'after the refusal');
    await at.page.keyboard.type('!');
    await wait(300);
    same(await stands(at, FIRST), was, 'after the next letter');
    await kept(at, FIRST, false);
    expect(at.api.saves === 0 && md(at, FIRST) === words(MAX - 1), 'the refusal was saved');
  }],
  'undo after a refused paste takes back what went in before it': [topped(1), async (at) => {
    await edit(at, FIRST, 4);
    const was = await stands(at, FIRST);
    await at.page.keyboard.type('q');
    await REFUSED['a pasted link'](at);
    await wait(100);
    await at.page.keyboard.press(`${mod}+z`);
    await wait(300);
    same(await stands(at, FIRST), was, 'after the undo');
    await at.page.keyboard.press(`${mod}+Shift+z`);
    await saves(at, topped(1).replace('abcd', 'abcdq'));
  }],
  'cdp: a commit on a new line is cut on that line': [`${words(MAX - 7)}`, async (at) => {
    await edit(at, FIRST);
    await at.page.keyboard.press('Enter');
    await compose(at, LETTERS, '你好吗朋友们');
    await saves(at, `${words(MAX - 7)}\n\n你好吗朋友`);
  }],
  'cdp: typing goes on after a cut commit': [words(MAX - 5), async (at) => {
    await edit(at, FIRST);
    await compose(at, LETTERS, '你好吗朋友们');
    await at.page.keyboard.press('Backspace');
    await at.page.keyboard.type('xy');
    await saves(at, `${words(MAX - 5)}你好吗朋x`);
  }],
  ...ordered('safari'),
  ...ordered('firefox'),
  ...(ENGINE === 'webkit' ? ordered('end first') : {}),
  'events: a word taken up again by the keyboard is cut': [words(MAX - 2), async (at) => {
    await edit(at, FIRST);
    await composeEvents(at, FIRST, 'firefox', ['efghz'], 'efghzabcd', words(MAX - 2).slice(-5));
    await saves(at, `${words(MAX - 2).slice(0, -5)}efghzab`);
  }],
  'cdp: undo goes on after bold was taken back': [words(MAX - 3), async (at) => {
    await edit(at, FIRST);
    await at.page.keyboard.type('q');
    await edit(at, FIRST, 5, 9);
    await at.page.keyboard.press(`${mod}+b`);
    await wait(100);
    expect((await at.page.evaluate(() => getSelection().toString())) === 'efgh', 'the picked words changed');
    await at.page.keyboard.press(`${mod}+z`);
    await saves(at, words(MAX - 3));
  }],
  'cdp: undo goes on after a commit was taken back': [words(MAX - 1), async (at) => {
    await edit(at, FIRST);
    await at.page.keyboard.type('q');
    await edit(at, FIRST, 5, 6);
    await compose(at, ['h'], '🎉');
    await wait(100);
    await at.page.keyboard.press(`${mod}+z`);
    await saves(at, words(MAX - 1));
  }],
  'cdp: undo goes on after a commit was cut': [words(MAX - 6), async (at) => {
    await edit(at, FIRST, 5);
    await at.page.keyboard.type('q');
    await edit(at, FIRST);
    await compose(at, LETTERS, '你好吗朋友们');
    await at.page.keyboard.press(`${mod}+z`);
    await wait(100);
    expect((await at.page.locator(box(FIRST)).textContent()).trim() === words(MAX - 6).replace('efgh', 'qefgh'), 'the commit was not undone alone');
    await at.page.keyboard.press(`${mod}+z`);
    await wait(100);
    expect((await at.page.locator(box(FIRST)).textContent()).trim() === words(MAX - 6), 'the letter was not undone');
    await at.page.keyboard.press(`${mod}+Shift+z`);
    await saves(at, words(MAX - 6).replace('efgh', 'qefgh'));
  }],
  'redo of what did not fit is taken back too': [words(MAX - 3), async (at) => {
    await edit(at, FIRST);
    await at.page.keyboard.type('q');
    await edit(at, FIRST, 5, 9);
    await at.page.keyboard.press(`${mod}+b`);
    await at.page.keyboard.press(`${mod}+Shift+z`);
    await saves(at, `${words(MAX - 3)}q`);
  }],
  'undo goes on after bold typing was taken back': [words(MAX - 3), async (at) => {
    await edit(at, FIRST);
    await at.page.keyboard.type('q');
    await at.page.keyboard.press(`${mod}+b`);
    await at.page.keyboard.type('r');
    await at.page.keyboard.press(`${mod}+z`);
    await saves(at, words(MAX - 3));
  }]
};

(async () => {
  const browser = await playwright[ENGINE].launch();
  const jobs = [false, true].flatMap((phone) => Object.entries(tests).map(([name, [start, run]]) => [`${phone ? 'phone' : 'desktop'}: ${name}`, phone, start, run])).filter(([name, phone]) => ONLY.test(name) && !(phone && name.includes('dragged')) && (ENGINE === 'chromium' || !/phone keyboard|cdp:/.test(name)));
  expect(jobs.length, `no test is called ${ONLY}`);
  let failed = 0;
  const line = async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const [name, phone, start, run] = job;
      const at = await open(browser, phone, start).catch((e) => ({ broken: e }));
      try {
        if (at.broken) throw at.broken;
        await run(at);
        console.log(`PASS  ${name}`);
      } catch (e) {
        failed += 1;
        console.log(`FAIL  ${name}: ${e.message.split('\n')[0]}`);
      } finally {
        await at.context?.close();
      }
    }
  };
  await Promise.all(Array.from({ length: Number(process.env.PAGES) || 6 }, line));
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
